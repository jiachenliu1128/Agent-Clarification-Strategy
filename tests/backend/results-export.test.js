import test from 'node:test';
import assert from 'node:assert/strict';
import { groupResults } from '../../src/results.js';
test('exports one key per participant with all rounds and timestamps, without repeated identifiers',()=>{
 const grouped=groupResults([
  {participant_id:'one',submitted_at:'time-a',result:{scenario:'paris',condition:'batch',ratings:{0:4}}},
  {participant_id:'one',submitted_at:'time-b',result:{scenario:'tokyo',condition:'sequential',messages:[]}},
  {participant_id:'two',submitted_at:'time-c',result:{scenario:'paris',condition:'batch'}},
 ]);
 assert.deepEqual(Object.keys(grouped),['one','two']);
 assert.deepEqual(Object.keys(grouped.one.results),['paris','tokyo']);
 assert.equal(grouped.one.results.paris.submitted_at,'time-a');
 assert.equal(grouped.one.results.paris.ratings[0],4);
 assert.ok(!JSON.stringify(grouped).includes('participant_id'));
 assert.deepEqual(groupResults([]),{});
});
