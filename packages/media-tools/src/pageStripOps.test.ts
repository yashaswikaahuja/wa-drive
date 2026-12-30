import test from 'node:test';
import assert from 'node:assert/strict';
import { deletePage, duplicatePage, movePage, type StripMark } from './pageStripOps.ts';

const pages = () => [
  { id: 'p0', cells: [{ id: 'a' }] },
  { id: 'p1', cells: [{ id: 'b' }, { id: 'c' }] },
  { id: 'p2', cells: [] as { id: string }[] },
];
const marks = (): StripMark[] => [
  { id: 't0', pageIndex: 0 },
  { id: 't1', pageIndex: 1 },
  { id: 't2', pageIndex: 2 },
];
const ids = (list: { id: string }[]) => list.map((p) => p.id);
const markPages = (list: StripMark[]) => Object.fromEntries(list.map((m) => [m.id as string, m.pageIndex]));

test('move: pages reorder and marks follow their page', () => {
  const r = movePage(pages(), marks(), 0, 2);
  assert.deepEqual(ids(r.pages), ['p1', 'p2', 'p0']);
  assert.deepEqual(markPages(r.marks), { t0: 2, t1: 0, t2: 1 });
  assert.equal(r.select, 2);
  const back = movePage(r.pages, r.marks, 2, 0);
  assert.deepEqual(ids(back.pages), ['p0', 'p1', 'p2']);
  assert.deepEqual(markPages(back.marks), { t0: 0, t1: 1, t2: 2 });
});

test('move: out of range or to the same place changes nothing', () => {
  const p = pages();
  const m = marks();
  for (const [from, to] of [[0, 0], [-1, 1], [0, 3], [1.5, 0]]) {
    const r = movePage(p, m, from!, to!);
    assert.equal(r.pages, p);
    assert.equal(r.marks, m);
  }
});

test('delete: the page and its marks go, later marks move up; the last page stays', () => {
  const r = deletePage(pages(), marks(), 1);
  assert.deepEqual(ids(r.pages), ['p0', 'p2']);
  assert.deepEqual(markPages(r.marks), { t0: 0, t2: 1 });
  assert.equal(r.select, 1);
  const end = deletePage(pages(), marks(), 2);
  assert.equal(end.select, 1, 'deleting the last page selects the new last one');
  const one = [{ id: 'only', cells: [] }];
  assert.equal(deletePage(one, [], 0).pages, one, 'one page left: not deleted');
});

test('duplicate: a copy right after, with new photo ids and copies of its marks', () => {
  let n = 0;
  const r = duplicatePage(pages(), marks(), 1, { newId: (p) => `${p}new${++n}` });
  assert.deepEqual(ids(r.pages), ['p0', 'p1', 'pnew1', 'p2']);
  assert.deepEqual(ids(r.pages[2]!.cells), ['cnew2', 'cnew3']);
  assert.deepEqual(r.copiedCells, [['b', 'cnew2'], ['c', 'cnew3']]);
  assert.equal(r.select, 2);
  const byPage = r.marks.map((m) => [m.id, m.pageIndex]).sort();
  assert.deepEqual(byPage, [['t0', 0], ['t1', 1], ['t1', 2], ['t2', 3]]);
  assert.deepEqual(ids(pages()[1]!.cells), ['b', 'c'], 'the original page is not changed');
});

test('marks without a page index count as page 1', () => {
  const r = deletePage(pages(), [{ id: 'x' }], 0);
  assert.deepEqual(r.marks, []);
});
