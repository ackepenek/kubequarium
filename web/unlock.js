// How to allow changes, in words and as a command. The top bar and the dialogs take it from here, and nobody writes it a second time.
import { APP_NAME } from './name.js';

// The name as one word of a POSIX shell. A name that cannot be shown safely becomes a placeholder.
const word = (name) => (/^[\w.:/@-]+$/.test(name) ? name : /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(name) ? 'CONTEXT' : `'${name.replaceAll("'", "'\\''")}'`);
export const unlockCommand = (context) => `./kubequarium -allow-write ${word(context)}`;

// lock: 'readonly' or 'nokey' of writeLock(). command is '' if a command does not help.
export const unlockText = (lock, context) => (lock === 'nokey'
  ? { title: 'Read-only in this tab', text: 'To make changes, open the address from your terminal.', command: '' }
  : { title: 'This cluster is read-only here', text: `${APP_NAME} can only look at it. To allow changes, stop the program and start it with:`, command: unlockCommand(context) });
