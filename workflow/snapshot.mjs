import {readFileSync} from 'node:fs';
import {initialState,localDate,assertInvariants,handover} from '../dist/core/domain.mjs';
import {POLICIES} from '../dist/core/policies.mjs';

// Only pass room numbers and operational status to the agents.
const today=localDate();
const state=process.argv[2]?JSON.parse(readFileSync(process.argv[2],'utf8')):initialState(today);
assertInvariants(state);
const h=handover(state,today);
const ids=rooms=>rooms.map(r=>r.id);
const facts={
  date:today,revision:state.revision,
  今日应退:h.departures.filter(d=>!d.overdue).map(d=>d.roomId),
  逾期未退:h.departures.filter(d=>d.overdue).map(d=>d.roomId),
  待清扫:ids(h.cleaning.filter(r=>r.status==="dirty")),
  清扫中:ids(h.cleaning.filter(r=>r.status==="cleaning")),
  到店前优先清扫:ids(h.cleaning.filter(r=>r.urgent)),
  待复核:ids(h.inspection),维修中:ids(h.maintenance)
};
console.log(JSON.stringify({facts,policies:POLICIES}));
