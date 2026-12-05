import assert from 'node:assert/strict';
import {DATA,generatePlan,fitDegreePrerequisites,restoreState} from '../dist/planner.js';
const conditions={
 EGR4300:'Engineering internship requires verified French proficiency.',
 INT4012:'Fieldwork requires verified French proficiency.',
 INT4302:'Internship report follows completed fieldwork.',
 ECO2315:'BSESS economics option requires STA2401.',
 AER3302:'Aerospace option requires an additional prerequisite.'
};
let count=0;
for(const program of DATA.programs.filter(p=>p.level==='undergraduate')){
 for(const track of program.tracks.length?program.tracks:[{}]){
  const {profile,courses}=fitDegreePrerequisites({program:program.id,track:track.id,startYear:2026,summers:true});
  const terms=generatePlan(profile);
  for(const id of terms.find(t=>t.id==='pending')?.courses||[]){
   const course=courses.find(c=>c.id===id);
   assert.ok(conditions[course.code]&&program.id!=='BBA',program.id+' '+track.id+': '+course.code);
  }
  const legacy={version:2,dataVersion:'aui-2025-26-r6-bsems-materials',terms,profile,completed:[]};
  assert.deepEqual(restoreState(legacy).terms,terms);
  assert.equal(restoreState(legacy).dataVersion,DATA.version);
  count++;
 }
}
assert.equal(count,29);
