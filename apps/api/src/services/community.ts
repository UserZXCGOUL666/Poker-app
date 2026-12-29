import { Prisma } from '@prisma/client';
import { prisma } from '../db.js';

export const metrics = ['UNIQUE_PLAYERS','REGISTRATIONS','ATTENDANCE','BUYINS','ADDONS','REBUYS','REENTRIES','ELIMINATIONS','FINAL_TABLES','WINS','LOSSES','CUSTOM','PTS'] as const;
export type Metric = typeof metrics[number];
type Counts = Record<Metric, number>;
type TournamentFacts = {
 id: string; startsAt: Date; status: string;
 registrations: { userId: string; status: string; factionSlot: number | null }[];
 results: { userId: string; place: number; points: number; isFinalTable: boolean; factionSlot: number | null }[];
 playerActions: { userId: string; type: string; value: number }[];
};
export function emptyCounts(): Counts { return Object.fromEntries(metrics.map(m => [m,0])) as Counts; }
export function countMetrics(tournaments: TournamentFacts[], slot?: number | null): Counts {
 const counts = emptyCounts(), unique = new Set<string>();
 const accepts = (actual: number | null) => slot === undefined || actual === slot;
 for (const t of tournaments) {
  if (t.status === 'CANCELLED') continue;
  const reg = new Map(t.registrations.map(r => [r.userId,r]));
  const results = new Map(t.results.map(r => [r.userId,r]));
  const factionOf = (id: string) => reg.get(id)?.factionSlot ?? results.get(id)?.factionSlot ?? null;
  const registered = new Set(t.registrations.filter(r => ['REGISTERED','WAITLISTED','CHECKED_IN','PLAYED'].includes(r.status) && accepts(r.factionSlot)).map(r => r.userId));
  const attended = new Set([...t.registrations.filter(r => ['CHECKED_IN','PLAYED'].includes(r.status) && accepts(r.factionSlot)).map(r => r.userId), ...t.results.filter(r => accepts(r.factionSlot)).map(r => r.userId)]);
  const buyins = new Set(attended);
  for (const u of attended) unique.add(u);
  counts.REGISTRATIONS += registered.size;
  counts.ATTENDANCE += attended.size;
  for (const a of t.playerActions) {
   if (!accepts(factionOf(a.userId))) continue;
   if (a.type === 'BUYIN') { buyins.add(a.userId); unique.add(a.userId); }
   else if (a.type === 'ADDON') counts.ADDONS += a.value;
   else if (a.type === 'REBUY') counts.REBUYS += a.value;
   else if (a.type === 'REENTRY') counts.REENTRIES += a.value;
   else if (a.type === 'ELIMINATION') counts.ELIMINATIONS += 1;
   else if (a.type === 'CUSTOM') counts.CUSTOM += a.value;
  }
  counts.BUYINS += buyins.size;
  for (const r of t.results) {
   if (!accepts(r.factionSlot)) continue;
   counts.FINAL_TABLES += Number(r.isFinalTable);
   counts.WINS += Number(r.place === 1);
   counts.LOSSES += Number(r.place > 1);
   counts.PTS += r.points;
  }
 }
 counts.UNIQUE_PLAYERS = unique.size;
 return counts;
}
export async function seasonFacts(seasonId: string) {
 return prisma.tournament.findMany({where:{seasonId, status:{not:'CANCELLED'}}, orderBy:{startsAt:'desc'},select:{
  id:true,title:true,startsAt:true,status:true,
  registrations:{select:{userId:true,status:true,factionSlot:true}},
  results:{select:{userId:true,place:true,points:true,isFinalTable:true,factionSlot:true}},
  playerActions:{select:{userId:true,type:true,value:true}}
 }});
}
export const factionNames = ['Красные','Чёрные','Бубны','Трефы'];
export const factionColors = ['#BA4653','#626873','#B9894E','#397A65'];
export function factionInfo(slot: number) { return {slot,name:factionNames[slot],color:factionColors[slot]}; }
export async function communityData(userId: string, admin = false, seasonId?: string) {
 const season = await prisma.season.findFirst({where:seasonId && admin ? {id:seasonId} : {isActive:true}, orderBy:{startsAt:'desc'}});
 if (!season) return {season:null, membership:null, factions:[],goals:[],tournaments:[],members:[]};
 const [members, goals, tournaments] = await Promise.all([
  prisma.factionMembership.findMany({where:{seasonId:season.id},include:{user:{select:{id:true,firstName:true,lastName:true,nickname:true}}}}),
  prisma.communityGoal.findMany({where:{seasonId:season.id,...(!admin?{published:true}:{})},orderBy:{createdAt:'desc'}}),
  seasonFacts(season.id)
 ]);
 const membership = members.find(m=>m.userId===userId);
 return {season:{id:season.id,name:season.name,startsAt:season.startsAt,endsAt:season.endsAt,factionCount:season.factionCount,customUnitName:season.customUnitName,finalizedAt:season.finalizedAt,isActive:season.isActive},
  membership:membership?factionInfo(membership.slot):null,
  factions:Array.from({length:season.factionCount},(_,slot)=>({...factionInfo(slot),members:members.filter(m=>m.slot===slot).length,counts:countMetrics(tournaments,slot)})),
  goals:goals.map(g=>({...g,progress:countMetrics(tournaments.filter(t=>t.startsAt>=g.startsAt&&t.startsAt<g.endsAt),g.slot===null?undefined:g.slot)[g.metric as Metric]??0})),
  tournaments:admin?tournaments.map(t=>({id:t.id,title:t.title,startsAt:t.startsAt,status:t.status,participants:[...new Set([...t.registrations.filter(r=>!['CANCELLED','WAITLISTED'].includes(r.status)).map(r=>r.userId),...t.results.map(r=>r.userId)])],counts:countMetrics([t]),factions:Array.from({length:season.factionCount},(_,slot)=>({slot,counts:countMetrics([t],slot)})),unassigned:countMetrics([t],null)})):[],
  members:admin?members.map(m=>({userId:m.userId,slot:m.slot,user:m.user})):[]};
}
export async function serial<T>(fn:(tx:Prisma.TransactionClient)=>Promise<T>) {
 for(let i=0;;i++) try {return await prisma.$transaction(fn,{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});}
 catch(e){if(i>=3||!(e instanceof Prisma.PrismaClientKnownRequestError)||!['P2034','P2002'].includes(e.code))throw e;}
}
export function defaultTournamentScore(place:number){return [500,350,250,150,100,75,60,50,40,30][place-1]??20;}
