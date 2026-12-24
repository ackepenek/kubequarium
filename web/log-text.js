// Package D: pure functions for the text of a log.

// Colour codes, links and other commands for a terminal, and control characters that nobody can see.
const COMMANDS = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\-_])/g;
const CONTROL = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f]/g; // a tab stays
export const clean = (line) => line.replace(COMMANDS, '').replace(CONTROL, '');

// Kubernetes sends nanoseconds, and Date knows only milliseconds.
export function isAfter(a, b) {
  const difference = Date.parse(a) - Date.parse(b);
  if (difference) return difference > 0;
  const fraction = (time) => (time.match(/\.(\d+)/)?.[1] || '').padEnd(9, '0');
  return fraction(a) > fraction(b);
}

const two = (n) => String(n).padStart(2, '0');
// The time of the reader's clock, as 14:03:07.120
export function clockTime(time) {
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? '' : `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}.${String(date.getMilliseconds()).padStart(3, '0')}`;
}

// A finder for the text that the user typed, or null. A regular expression keeps the positions right:
// toLowerCase() can change the length of a text.
export const finder = (query) => (query ? new RegExp(query.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'), 'giu') : null);

// The text in pieces: [{ text, hit }]
export function split(text, find) {
  const pieces = [];
  let end = 0;
  for (const { 0: hit, index } of find ? text.matchAll(find) : []) {
    if (index > end) pieces.push({ text: text.slice(end, index), hit: false });
    pieces.push({ text: hit, hit: true });
    end = index + hit.length;
  }
  if (end < text.length) pieces.push({ text: text.slice(end), hit: false });
  return pieces;
}

const codeText = (exitCode) => (exitCode === null ? 'The exit code is not known.' : null);
export function endText(exitCode, { previous, empty }) {
  if (previous) return `End of the previous run. ${codeText(exitCode) || `Exit code ${exitCode}.`}`;
  const how = codeText(exitCode) || `It stopped with exit code ${exitCode}.`;
  return `${empty ? 'This run wrote nothing.' : 'This is the last run.'} ${how}`;
}

// Why there are no lines. "other" shows what Kubernetes says.
export const REASONS = {
  forbidden: 'You may not read logs in this namespace.',
  outside: 'You may not read logs in this namespace.',
  notstarted: 'The container has not started. See Summary.',
  gone: 'This pod is gone, so its log can not be read any more.',
};
