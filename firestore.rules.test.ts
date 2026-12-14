import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const rulesContent = fs.readFileSync('firestore.rules', 'utf8');

test('firestore.rules includes rules_version 2 and default deny catch-all', () => {
  assert.match(rulesContent, /rules_version\s*=\s*'2'/);
  assert.match(rulesContent, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('firestore.rules enforces email_verified, size limits, and no blanket list on /users', () => {
  assert.match(rulesContent, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesContent, /isValidId\(/);
  assert.match(rulesContent, /isValidUserProfile\(/);
  assert.match(rulesContent, /allow list: if isAdmin\(\)/);
  assert.match(rulesContent, /request\.time/);
});
