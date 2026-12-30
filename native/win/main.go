//go:build windows

// The Windows twin of ../mcp.swift: what Claude or Codex starts to reach Grok Fleet. It speaks MCP on its own stdin and stdout, and hands
// each tool call to the app through the app's pipe. The app is opened, minimized, only when a tool is really used. No key passes through here.
package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
)

var testing = "" // set only in the build the tests use

type M = map[string]any

var (
	note, toolsFile, app string
	patience             = 40 * time.Second
	opening, out         sync.Mutex
	going                sync.WaitGroup
)

func text(s string, bad bool) M { return M{"content": []M{{"type": "text", "text": s}}, "isError": bad} }

func connect() *os.File {
	name, err := os.ReadFile(note)
	if err != nil || !strings.HasPrefix(string(name), `\\.\pipe\grok-fleet-`) {
		return nil
	}
	for i := 0; i < 20; i++ {
		f, err := os.OpenFile(string(name), os.O_RDWR, 0)
		if err == nil {
			return f
		}
		if pe, ok := err.(*os.PathError); !ok || pe.Err != syscall.Errno(231) { // 231: all its places are taken for a moment
			return nil
		}
		time.Sleep(50 * time.Millisecond)
	}
	return nil
}
func openApp() {
	if testing != "" {
		return
	}
	for _, flags := range []uint32{0x01000008, 0x00000008} { // on its own, so it stays when Claude or Codex closes; out of their group of programs where that is allowed
		c := exec.Command(app, "--behind")
		c.Dir = filepath.Dir(app)
		c.SysProcAttr = &syscall.SysProcAttr{CreationFlags: flags}
		if c.Start() == nil {
			_ = c.Process.Release()
			return
		}
	}
}
func reach() *os.File {
	if f := connect(); f != nil {
		return f
	}
	opening.Lock() // several calls at once open it once
	defer opening.Unlock()
	if f := connect(); f != nil {
		return f
	}
	openApp()
	for end := time.Now().Add(patience); time.Now().Before(end); time.Sleep(300 * time.Millisecond) {
		if f := connect(); f != nil {
			return f
		}
	}
	return nil
}
func ask(tool string, args any) M {
	f := reach()
	if f == nil {
		return text("Grok Fleet 앱을 열지 못했어요. 앱을 직접 열고 다시 시도해 주세요.", true)
	}
	defer f.Close()
	line, err := json.Marshal(M{"tool": tool, "args": args})
	if err != nil {
		return text("읽을 수 없는 요청이에요.", true)
	}
	var o struct {
		Text  *string `json:"text"`
		Error bool    `json:"error"`
	}
	if _, err = f.Write(append(line, '\n')); err == nil {
		var back []byte
		back, _ = bufio.NewReader(f).ReadBytes('\n')
		err = json.Unmarshal(back, &o)
	}
	if err != nil || o.Text == nil {
		return text("Grok Fleet 앱이 도중에 꺼졌어요. fleet_jobs로 어디까지 됐는지 확인하세요.", true)
	}
	return text(*o.Text, o.Error)
}
func reply(id json.RawMessage, body M) {
	body["jsonrpc"], body["id"] = "2.0", id
	d, err := json.Marshal(body)
	if err != nil {
		return
	}
	out.Lock()
	defer out.Unlock()
	_, _ = os.Stdout.Write(append(d, '\n'))
}

func main() {
	exe, _ := os.Executable()
	here := filepath.Dir(exe)
	note, toolsFile, app = filepath.Join(os.Getenv("APPDATA"), "Grok Fleet", "mcp-pipe.txt"), filepath.Join(here, "mcp-tools.json"), filepath.Join(filepath.Dir(here), "Grok Fleet.exe")
	if testing != "" {
		note, toolsFile, patience = os.Getenv("FLEET_TEST_SOCK"), os.Getenv("FLEET_TEST_TOOLS"), 3*time.Second
	}
	var sheet struct {
		Tools        []json.RawMessage `json:"tools"`
		Instructions string            `json:"instructions"`
	}
	if raw, err := os.ReadFile(toolsFile); err != nil || json.Unmarshal(raw, &sheet) != nil {
		fmt.Fprintln(os.Stderr, "Grok Fleet: the list of tools is missing")
		os.Exit(1)
	}
	names := map[string]bool{}
	for _, t := range sheet.Tools {
		var n struct{ Name string }
		_ = json.Unmarshal(t, &n)
		names[n.Name] = true
	}
	in := bufio.NewReader(os.Stdin)
	for {
		line, err := in.ReadBytes('\n')
		line = bytes.TrimPrefix(line, []byte("\xef\xbb\xbf")) // some Windows programs begin what they send with this mark
		if len(strings.TrimSpace(string(line))) > 0 {
			var m struct {
				ID     json.RawMessage `json:"id"`
				Method string          `json:"method"`
				Params struct {
					ProtocolVersion string `json:"protocolVersion"`
					Name            string `json:"name"`
					Arguments       any    `json:"arguments"`
				} `json:"params"`
			}
			if json.Unmarshal(line, &m) != nil {
				reply(json.RawMessage("null"), M{"error": M{"code": -32700, "message": "Parse error"}})
			} else if m.ID != nil && m.Method != "" { // notices need no answer
				switch m.Method {
				case "initialize":
					v := "2025-06-18"
					for _, k := range []string{"2024-11-05", "2025-03-26", "2025-11-25"} {
						if k == m.Params.ProtocolVersion {
							v = k
						}
					}
					reply(m.ID, M{"result": M{"protocolVersion": v, "capabilities": M{"tools": M{}}, "serverInfo": M{"name": "grok-fleet", "title": "Grok Fleet", "version": "1.0.0"}, "instructions": sheet.Instructions}})
				case "ping":
					reply(m.ID, M{"result": M{}})
				case "tools/list":
					reply(m.ID, M{"result": M{"tools": sheet.Tools}})
				case "tools/call":
					if !names[m.Params.Name] {
						reply(m.ID, M{"error": M{"code": -32602, "message": "Unknown tool"}})
						break
					}
					args := m.Params.Arguments
					if args == nil {
						args = M{}
					}
					going.Add(1)
					go func() { defer going.Done(); reply(m.ID, M{"result": ask(m.Params.Name, args)}) }()
				default:
					reply(m.ID, M{"error": M{"code": -32601, "message": "Method not found"}})
				}
			}
		}
		if err != nil {
			break
		}
	}
	done := make(chan struct{})
	go func() { going.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
	}
}
