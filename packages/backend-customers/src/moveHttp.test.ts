import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MERGE_HTTP, MOVE_HTTP, RENAME_HTTP } from './personFolders.js';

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

// POST /persons/:id/rename and /merge must answer exactly as before renamePerson / mergePeople.
test('the rename and merge routes answer each refusal as before the refactor', () => {
  assert.deepEqual(RENAME_HTTP, {
    invalid_name: [400, 'Name must be 2 to 120 characters'],
    person_not_found: [404, 'Person not found'],
    name_taken: [409, 'Another person on this phone already has that name. Merge them instead.'],
  });
  assert.deepEqual(MERGE_HTTP, {
    same_person: [400, 'Pick a different person'],
    person_not_found: [404, 'Person not found'],
    different_phones: [400, 'Both people must be on the same customer phone'],
  });
});