import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unlockCommand, unlockText } from '../../web/unlock.js';

test('the command that allows changes is safe to paste', () => {
  assert.equal(unlockCommand('arn:aws:eks:eu-1:12:cluster/a'), './kubequarium -allow-write arn:aws:eks:eu-1:12:cluster/a');
  assert.equal(unlockCommand("my 'own' $(x)"), "./kubequarium -allow-write 'my '\\''own'\\'' $(x)'");
  assert.equal(unlockCommand('a\nrm'), './kubequarium -allow-write CONTEXT');
  assert.match(unlockText('readonly', 'a').command, /-allow-write a$/);
  assert.equal(unlockText('nokey', 'a').command, '', 'only the address of the terminal helps');
});
