import { describe,it,expect } from 'vitest';
import {countMetrics,defaultTournamentScore} from './community.js';
const tournament = {
 id:'t', startsAt:new Date(),status:'FINISHED',
 registrations:[
  {userId:'a', status:'PLAYED',factionSlot:0},
  {userId:'b', status:'CHECKED_IN',factionSlot:1},
  {userId:'c', status:'WAITLISTED',factionSlot:0},
  {userId:'d', status:'CANCELLED',factionSlot:1}
 ],
 results:[
  {userId:'a',place:1,points:500,isFinalTable:true,factionSlot:0},
  {userId:'b',place:2,points:350,isFinalTable:true,factionSlot:1}
 ],
 playerActions:[
  {userId:'a',type:'BUYIN',value:1},{userId:'a',type:'BUYIN',value:1},
  {userId:'a',type:'REBUY',value:2},{userId:'a',type:'ADDON',value:1},
  {userId:'b',type:'ELIMINATION',value:1},{userId:'b',type:'REENTRY',value:1},
  {userId:'b',type:'ELIMINATION',value:1},
  {userId:'a',type:'CUSTOM',value:6},{userId:'a',type:'CUSTOM',value:-2}
 ]
};
describe('community metrics',()=>{
 it('counts unique registrations, attendance and buy-ins independently of entries',()=>{
  expect(countMetrics([tournament])).toMatchObject({UNIQUE_PLAYERS:2,REGISTRATIONS:3,ATTENDANCE:2,BUYINS:2,REBUYS:2,ADDONS:1,REENTRIES:1,ELIMINATIONS:2,FINAL_TABLES:2,WINS:1,LOSSES:1,CUSTOM:4,PTS:850});
 });
 it('uses faction snapshot, including signed corrections',()=>{
  expect(countMetrics([tournament],0)).toMatchObject({REGISTRATIONS:2,UNIQUE_PLAYERS:1,PTS:500,CUSTOM:4,WINS:1});
  expect(countMetrics([tournament],1)).toMatchObject({UNIQUE_PLAYERS:1,PTS:350,CUSTOM:0,LOSSES:1});
 });
 it('deduplicates across tournaments only for unique players',()=>{
  expect(countMetrics([tournament,{...tournament,id:'t2'}])).toMatchObject({UNIQUE_PLAYERS:2,REGISTRATIONS:6,ATTENDANCE:4,PTS:1700});
 });
 it('excludes cancelled tournaments',()=>{
  expect(countMetrics([{...tournament,status:'CANCELLED'}])).toMatchObject({REGISTRATIONS:0,PTS:0,CUSTOM:0});
 });
 it('preserves existing default score schedule',()=>{expect([1,2,6,11].map(defaultTournamentScore)).toEqual([500,350,75,20]);});
});
