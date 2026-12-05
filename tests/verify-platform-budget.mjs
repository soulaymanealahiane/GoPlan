import {scrubStudentInput} from '../server/privacy-filter.mjs';
import assert from 'node:assert/strict';
import { localDatabase } from '../server/local-db.mjs';
import { reservePlatformBudget } from '../server/platform-budget.mjs';
import { followsSeason } from '../dist/term-sequence.js';
const DB=localDatabase(':memory:');
const env={DB,GOPLAN_MONTHLY_AI_CENTS:50,GOPLAN_DEMO_AI_REQUESTS:1};
const charge=(user,id,month='2026-12')=>reservePlatformBudget(env,user,id,new Date(month+'-01T00:00:00Z'));
await charge('a','1');
await assert.rejects(charge('a','2'),{code:'PLATFORM_BUDGET'});
const race=await Promise.allSettled([charge('b','3'),charge('c','4')]);
assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
await assert.rejects(charge('d','5'),{code:'PLATFORM_BUDGET'});
await charge('d','6','2027-01');
env.GOPLAN_ACCESS_MODE='roster';
await charge('d','7','2027-01');
env.GOPLAN_MONTHLY_AI_CENTS=0;
await assert.rejects(charge('e','8','2027-02'),{code:'PLATFORM_BUDGET'});
assert.ok(followsSeason('Fall',{season:'Fall',year:2026},{season:'Spring',year:2027}));
assert.ok(!followsSeason('Spring',{season:'Spring',year:2025},{season:'Summer',year:2026}));
DB.close();

assert.deepEqual(scrubStudentInput({goal:'Contact x@example.edu, +212612345678, CIN AB123456.'}),{goal:'Contact [email removed], [phone removed], [ID removed].'});

for(const value of ['127.0.0.1','10.0.0.1','::1','::ffff:192.168.1.1','169.254.169.254'])assert.equal(publicAddress(value),false);
assert.equal(publicAddress('1.1.1.1'),true);
import {publicAddress} from '../server/node-public-fetch.mjs';
