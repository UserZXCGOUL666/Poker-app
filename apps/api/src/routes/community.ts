import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { AppError } from '../errors.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { communityData, metrics, serial } from '../services/community.js';
import { applyClubXpInTransaction } from '../services/loyalty.js';
import { writeAudit } from '../services/audit.js';

export const communityRouter = Router();
communityRouter.use(requireAuth);
communityRouter.get('/',async(req,res)=>res.json(await communityData(req.auth!.userId)));
communityRouter.get('/admin',requireAdmin,async(req,res)=>res.json(await communityData(req.auth!.userId,true,typeof req.query.seasonId==='string'?req.query.seasonId:undefined)));
const id = z.string().min(1);
const goalSchema = z.object({seasonId:id,title:z.string().trim().min(2).max(120),slot:z.number().int().min(0).max(3).nullable(),metric:z.enum(metrics),target:z.number().int().min(1).max(10000000),startsAt:z.coerce.date(),endsAt:z.coerce.date(),published:z.boolean()}).refine(g=>g.endsAt>g.startsAt);
async function checkGoal(g:z.infer<typeof goalSchema>){
 const s=await prisma.season.findUnique({where:{id:g.seasonId}});
 if(!s||s.finalizedAt||g.slot!==null&&g.slot>=s.factionCount)throw new AppError('Недоступный сезон или фракция',409);
}
communityRouter.post('/admin/goals',requireAdmin,async(req,res)=>{
 const g=goalSchema.parse(req.body);await checkGoal(g);
 const result=await prisma.$transaction(async tx=>{const goal=await tx.communityGoal.create({data:g});await writeAudit(tx,{actorId:req.auth!.userId,action:'COMMUNITY_GOAL_CREATED',entityType:'CommunityGoal',entityId:goal.id,summary:g.title});return goal;});res.json(result);
});
communityRouter.put('/admin/goals/:id',requireAdmin,async(req,res)=>{
 const g=goalSchema.parse(req.body);await checkGoal(g);
 const old=await prisma.communityGoal.findUnique({where:{id:String(req.params.id)}});
 if(!old||old.seasonId!==g.seasonId)throw new AppError('Цель не найдена в сезоне',404);
 res.json(await prisma.$transaction(async tx=>{const goal=await tx.communityGoal.update({where:{id:old.id},data:g});await writeAudit(tx,{actorId:req.auth!.userId,action:'COMMUNITY_GOAL_UPDATED',entityType:'CommunityGoal',entityId:goal.id,summary:g.title});return goal;}));
});
communityRouter.patch('/admin/season/:id',requireAdmin,async(req,res)=>{
 const data=z.object({customUnitName:z.string().trim().min(1).max(50),factionCount:z.union([z.literal(2),z.literal(4)])}).parse(req.body);
 const result=await serial(async tx=>{
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'connectors-factions:'+String(req.params.id)}))::text`;
  const s=await tx.season.findUnique({where:{id:String(req.params.id)}});
  if(!s||s.finalizedAt)throw new AppError('Сезон закрыт',409);
  if(s.factionCount!==data.factionCount){
   const used=await tx.tournament.count({where:{seasonId:s.id,OR:[{registrations:{some:{}}},{results:{some:{}}}]}});
   if(used||await tx.communityGoal.count({where:{seasonId:s.id}}))throw new AppError('Число фракций можно менять только до регистрации игроков и создания целей',409);
   await tx.factionMembership.deleteMany({where:{seasonId:s.id}});
  }
  const updated=await tx.season.update({where:{id:s.id},data});
  if(s.factionCount!==data.factionCount){
   const users=await tx.user.findMany({select:{id:true},orderBy:[{createdAt:'asc'},{id:'asc'}]});
   await tx.factionMembership.createMany({data:users.map((u,i)=>({seasonId:s.id,userId:u.id,slot:i%data.factionCount}))});
  }
  await writeAudit(tx,{actorId:req.auth!.userId,action:'FACTION_SETTINGS',entityType:'Season',entityId:s.id,summary:'Настройки фракций и условной единицы'});return updated;
 });res.json(result);
});
communityRouter.patch('/admin/members/:userId',requireAdmin,async(req,res)=>{
 const data=z.object({seasonId:id,slot:z.number().int().min(0).max(3)}).parse(req.body);
 const result=await serial(async tx=>{
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'connectors-factions:'+data.seasonId}))::text`;
  const s=await tx.season.findUnique({where:{id:data.seasonId}});
  if(!s||s.finalizedAt||data.slot>=s.factionCount)throw new AppError('Недоступный сезон или фракция',409);
  const old=await tx.factionMembership.findUnique({where:{seasonId_userId:{seasonId:s.id,userId:String(req.params.userId)}}});
  if(!old)throw new AppError('Игрок не распределён',404);
  if(old.slot===data.slot)return old;
  const counts=await tx.factionMembership.groupBy({by:['slot'],where:{seasonId:s.id},_count:{_all:true}});
  const sizes=Array.from({length:s.factionCount},(_,i)=>counts.find(c=>c.slot===i)?._count._all??0);
  // Swap with a member of target faction if a simple transfer would unbalance membership.
  sizes[old.slot]--;sizes[data.slot]++;
  if(Math.max(...sizes)-Math.min(...sizes)>1){
   const partner=await tx.factionMembership.findFirst({where:{seasonId:s.id,slot:data.slot},orderBy:[{assignedAt:'desc'},{userId:'asc'}]});
   if(!partner)throw new AppError('Перевод нарушит баланс',409);
   await tx.factionMembership.update({where:{seasonId_userId:{seasonId:s.id,userId:partner.userId}},data:{slot:old.slot}});
   await writeAudit(tx,{actorId:req.auth!.userId,action:'FACTION_SWAP',entityType:'FactionMembership',entityId:partner.userId,summary:'Балансирующий обмен фракцией',before:{slot:data.slot},after:{slot:old.slot}});
  }
  const member=await tx.factionMembership.update({where:{seasonId_userId:{seasonId:s.id,userId:old.userId}},data:{slot:data.slot}});
  await writeAudit(tx,{actorId:req.auth!.userId,action:'FACTION_TRANSFER',entityType:'FactionMembership',entityId:old.userId,summary:'Ручной перевод во фракцию',before:{slot:old.slot},after:{slot:data.slot}});return member;
 });res.json(result);
});
// Signed adjustment for the custom unit, including a finished tournament in an open season.
communityRouter.post('/admin/tournaments/:id/custom',requireAdmin,async(req,res)=>{
 const input=z.object({userId:id,value:z.number().int().min(-100000).max(100000).refine(n=>n!==0),reason:z.string().trim().min(2).max(200)}).parse(req.body);
 const tournamentId=String(req.params.id);
 const adjustment=await serial(async tx=>{
  const t=await tx.tournament.findUnique({where:{id:tournamentId},include:{season:true,registrations:{where:{userId:input.userId,status:{notIn:['CANCELLED','WAITLISTED']}}},results:{where:{userId:input.userId}}}});
  if(!t||t.status==='CANCELLED'||t.season.finalizedAt)throw new AppError('Турнир недоступен для корректировки',409);
  if(!t.registrations.length&&!t.results.length)throw new AppError('Игрок не участвовал в турнире',409);
  const a=await tx.tournamentPlayerAction.create({data:{tournamentId,userId:input.userId,createdById:req.auth!.userId,type:'CUSTOM',value:input.value,note:input.reason}});
  await writeAudit(tx,{actorId:req.auth!.userId,action:'CUSTOM_METRIC_ADJUSTED',entityType:'TournamentPlayerAction',entityId:a.id,summary:t.season.customUnitName+': '+input.value,after:{userId:input.userId,tournamentId,value:input.value,reason:input.reason}});
  return a;
 });res.json(adjustment);
});
const itemSchema=z.object({title:z.string().trim().min(2).max(70),kind:z.enum(['FRAME','BACKGROUND','TITLE','BADGE']),color:z.string().regex(/^#[0-9a-f]{6}$/i),price:z.number().int().min(0).max(1000000),active:z.boolean()});
communityRouter.get('/cosmetics',async(req,res)=>{
 const userId=req.auth!.userId;
 const [user,items,owned]=await Promise.all([prisma.user.findUniqueOrThrow({where:{id:userId},select:{clubXp:true,lifetimeXp:true}}),prisma.cosmeticItem.findMany({where:{active:true},orderBy:{price:'asc'}}),prisma.userCosmetic.findMany({where:{userId},include:{item:true}})]);
 res.json({...user,items,owned});
});
communityRouter.get('/admin/cosmetics',requireAdmin,async(_req,res)=>res.json(await prisma.cosmeticItem.findMany({orderBy:{title:'asc'}})));
communityRouter.post('/admin/cosmetics',requireAdmin,async(req,res)=>res.json(await prisma.cosmeticItem.create({data:itemSchema.parse(req.body)})));
communityRouter.put('/admin/cosmetics/:id',requireAdmin,async(req,res)=>{
 const itemId=String(req.params.id),data=itemSchema.parse(req.body);
 res.json(await serial(async tx=>{
  const old=await tx.cosmeticItem.findUnique({where:{id:itemId}});
  if(!old)throw new AppError('Предмет не найден',404);
  if(old.kind!==data.kind&&await tx.userCosmetic.count({where:{itemId}}))throw new AppError('Тип уже приобретённого предмета менять нельзя',409);
  return tx.cosmeticItem.update({where:{id:itemId},data});
 }));
});
communityRouter.post('/cosmetics/:id/buy',async(req,res)=>{
 const userId=req.auth!.userId,itemId=String(req.params.id);
 const result=await serial(async tx=>{
  const existing=await tx.userCosmetic.findUnique({where:{userId_itemId:{userId,itemId}}});
  if(existing)return existing;
  const item=await tx.cosmeticItem.findUnique({where:{id:itemId}});
  if(!item?.active)throw new AppError('Предмет недоступен',404);
  if(item.price)await applyClubXpInTransaction(tx,{userId,amount:-item.price,source:'COSMETIC_PURCHASE',reason:'Косметика: '+item.title,idempotencyKey:'cosmetic:'+userId+':'+itemId,metadata:{itemId}});
  return tx.userCosmetic.create({data:{userId,itemId}});
 });res.json(result);
});
communityRouter.post('/cosmetics/:id/equip',async(req,res)=>{
 const userId=req.auth!.userId,itemId=String(req.params.id);
 const {equipped}=z.object({equipped:z.boolean()}).parse(req.body);
 res.json(await serial(async tx=>{
  const item=await tx.userCosmetic.findUnique({where:{userId_itemId:{userId,itemId}},include:{item:true}});
  if(!item)throw new AppError('Предмет не приобретён',403);
  if(equipped)await tx.userCosmetic.updateMany({where:{userId,item:{kind:item.item.kind}},data:{equipped:false}});
  return tx.userCosmetic.update({where:{userId_itemId:{userId,itemId}},data:{equipped}});
 }));
});
