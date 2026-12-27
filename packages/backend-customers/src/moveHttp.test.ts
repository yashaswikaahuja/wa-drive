import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOVE_HTTP } from './personFolders.js';

// PATCH /api/customers/files/person must answer exactly as before moveFilesToPerson was split out.
test('the move route answers each refusal as before the refactor', () => {
  assert.deepEqual(MOVE_HTTP, {
    file_not_found: [404, 'File not found'],
    mixed_phones: [400, 'Files must belong to one customer phone'],
    no_phone: [400, 'These files have no customer phone'],
    wrong_person: [400, 'That person is not on this customer phone'],
    person_gone: [409, 'That person was merged or removed. Reload and try again.'],
  });
});
