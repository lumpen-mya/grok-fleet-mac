// Stands in for macOS Squirrel in the tests: says what it was asked, and fetches nothing.
const { EventEmitter } = require('node:events'), fs = require('node:fs');
module.exports = Object.assign(new EventEmitter(), { setFeedURL(o) { this.feed = o; }, checkForUpdates() { const bad = process.env.FLEET_TEST_LOG && fs.existsSync(`${process.env.FLEET_TEST_LOG}.bad`); setTimeout(() => (bad ? this.emit('error', new Error('RAW WORDS')) : this.emit('update-downloaded')), 700); }, quitAndInstall() { fs.writeFileSync(process.env.FLEET_TEST_LOG, JSON.stringify(this.feed)); } });
