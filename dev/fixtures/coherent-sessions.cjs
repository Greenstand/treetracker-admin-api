/* Explicit dev-only fixture command. Default is a rollback rehearsal. Never updates existing rows. */
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const batch='synthetic-sessions-20261208-v1';
const targets={
 esea:{org:'a7030f40-e681-4c86-9bbb-0d3a538b67d7',name:'00ESEA',batch,lat:-6.82,lon:37.66,region:'Morogoro',code:'DEMO-TZ-0',lastName:'Demo',projects:['Riverbank restoration','Community woodlot','Hillside regeneration']},
 fcc:{org:'ae7faf5d-46e2-4944-a6f9-5e65986b2e03',name:'FCC',batch:'synthetic-fcc-sessions-20261208-v1',lat:-5.07,lon:39.08,region:'Tanga',code:'DEMO-FCC-TZ-0',lastName:'FCC Demo',projects:['Coastal woodland','Village agroforestry','River corridor']},
};
function fixtureId(batch,key){const h=createHash('sha256').update(batch+':'+key).digest('hex');return h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-8'+h.slice(17,20)+'-'+h.slice(20,32);}
async function seed(pool,apply=false,target='esea'){const config=targets[target];assert(config,'Unknown fixture target');const {org,batch}=config,id=key=>fixtureId(batch,key);const db=await pool.connect();try{
 const identity=(await db.query('select current_database() db,inet_server_addr()::text server')).rows[0];assert.equal(identity.db,'treetracker');assert.equal(identity.server,'64.227.49.124/32','Only the verified dev server is permitted');
 await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='3s'");await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[batch]);
 const owner=(await db.query('select org_name from stakeholder.stakeholder where id=$1 and active',[org])).rows[0];assert.equal(owner?.org_name,config.name,'Expected canonical organization must exist and be active');
 const projectIds=[0,1,2].map(p=>id('project-'+p));
 const existing=await db.query('select id from stakeholder.project where id=any($1::uuid[])',[projectIds]);assert.equal(existing.rowCount,0,'This fixture batch already exists; do not overwrite or duplicate it');
 const image=(await db.query("select image_url from treetracker.capture where image_url like 'https:%' limit 1")).rows[0]?.image_url;assert(image,'An existing image is required');
 const base=new Date('2026-12-08T00:00:00Z'),ago=days=>new Date(base-days*86400000).toISOString();
 const projects=config.projects;
 for(let p=0;p<3;p++)await db.query(`insert into stakeholder.project(id,organization_id,code,name,description,starts_on,country,region,target_trees,target_captures,created_at) values($1,$2,$3,$4,$5,'2026-11-01','Tanzania',$7,600,1800,$6)`,[projectIds[p],org,config.code+(p+1),'Demo · '+projects[p],'Synthetic test site, not an actual planting project. '+batch,ago(40),config.region+' (synthetic demonstration)']);
 const names=['Amina','Baraka','Chiku','Daudi','Eliza','Faraji'];
 const all=[],sessions=[];
 for(let g=0;g<6;g++){
  const grower=id('grower-'+g),device=id('device-'+g),wallet=id('wallet-'+g),project=projectIds[Math.floor(g/2)],lat=config.lat+Math.floor(g/2)*0.015+(g%2)*0.003,lon=config.lon+Math.floor(g/2)*0.015;
  await db.query(`insert into treetracker.grower_account(id,wallet,organization_id,first_name,last_name,image_url,email,first_registration_at,created_at,updated_at,lat,lon,about) values($1,$2,$3,$4,$11,$5,$6,$7,$7,$7,$8,$9,$10)`,[grower,batch+'-'+g,org,names[g],image,names[g].toLowerCase()+'.'+target+'.demo@example.invalid',ago(35),lat,lon,'Fictional grower for '+batch,config.lastName]);
  await db.query('insert into treetracker.grower_account_org(id,grower_account_id,organization_id,created_at,updated_at) values($1,$2,$3,$4,$4)',[id('membership-'+g),grower,org,ago(35)]);
  await db.query('insert into stakeholder.project_grower(project_id,grower_account_id,joined_at) values($1,$2,$3)',[project,grower,ago(34)]);
  await db.query(`insert into field_data.device_configuration(id,device_identifier,brand,model,device,serial,hardware,manufacturer,app_build,app_version,os_version,sdk_version,logged_at,bulk_pack_file_name) values($1,$2,'Synthetic','Demo Android','Demo',$2,'Demo','Synthetic','fixture','2.1.3','13','33',$3,$4)`,[device,batch+'-device-'+g,ago(35),batch]);
  await db.query(`insert into field_data.wallet_registration(id,wallet,user_photo_url,grower_account_id,first_name,last_name,lat,lon,registered_at) values($1,$2,$3,$4,$5,$9,$6,$7,$8)`,[wallet,batch+'-'+g,image,grower,names[g],lat,lon,ago(35),config.lastName]);
  for(let round=0;round<4;round++){
   const session=id('session-'+g+'-'+round),segment=id('segment-'+g+'-'+round),days=[20,7,3,1][round];
   const start=new Date(base-days*86400000+(5+(g%2)*2)*3600000); // 08:00 or 10:00 EAT.
   const upload=new Date(start.getTime()+3*3600000),review=new Date(upload.getTime()+3600000);
   await db.query(`insert into field_data.session(id,device_configuration_id,originating_wallet_registration_id,target_wallet,organization,organization_id,project_id,start_time,created_at,processed_at,re_tracking,bulk_pack_file_name) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10,$11)`,[session,device,wallet,batch+'-'+g,owner.org_name,org,project,start,upload,round===1,batch]);
   const points=[];
   for(let n=0;n<30;n++){
    const row=Math.floor(n/6),col=row%2?5-n%6:n%6;
    // Serpentine walking survey: ~20m between trees. Follow-up returns to exactly the same trees.
    const la=Number((lat+row*0.00018+(round>=2?0.0015:0)).toFixed(7)),lo=Number((lon+col*0.00018).toFixed(7));
    const captured=new Date(start.getTime()+(n*100+60)*1000),capture=id('capture-'+g+'-'+round+'-'+n);
    const status=round<2?'approved':round===2?(n<20?'approved':n<25?'rejected':'unprocessed'):'unprocessed';
    const record={id:capture,reference_id:-(target==='fcc'?812081000000:812080000000)-g*1000-round*100-n,image_url:image,lat:la,lon:lo,gps_accuracy:4+n%3,note:'Synthetic '+projects[Math.floor(g/2)]+' / '+['initial survey','follow-up survey','mixed review','awaiting review'][round]+' / '+batch,status,rejection_reason:status==='rejected'?'Synthetic QA example: capture needs a clearer view':null,captured_at:captured.toISOString(),created_at:upload.toISOString(),updated_at:(status==='unprocessed'?upload:review).toISOString(),session_id:session,session_segment_id:segment,grower_account_id:grower,device_configuration_id:device,organization_id:org,tree_id:round<2?id('tree-'+g+'-'+n):null,extra_attributes:{synthetic:true,fixture_batch:batch,observation:round===1?'repeat':'initial'},reviewed_at:review.toISOString()};all.push(record);points.push([lo,la]);
   }
   await db.query(`insert into field_data.session_segment(id,session_id,starts_at,ends_at,processed_at,created_at,convex_hull) values($1,$2,$3,$4,$5,$5,ST_ConvexHull(ST_SetSRID(ST_GeomFromGeoJSON($6),4326)))`,[segment,session,start,new Date(start.getTime()+3060*1000),upload,JSON.stringify({type:'MultiPoint',coordinates:points})]);
   sessions.push(session);
  }
 }
 const json=JSON.stringify(all);
 const source=`jsonb_to_recordset($1::jsonb) AS r(id uuid,reference_id bigint,image_url text,lat numeric,lon numeric,gps_accuracy numeric,note text,status text,rejection_reason text,captured_at timestamptz,created_at timestamptz,updated_at timestamptz,session_id uuid,session_segment_id uuid,grower_account_id uuid,device_configuration_id uuid,organization_id uuid,tree_id uuid,extra_attributes jsonb,reviewed_at timestamptz)`;
 await db.query(`insert into field_data.raw_capture(id,reference_id,image_url,lat,lon,gps_accuracy,note,status,rejection_reason,captured_at,created_at,updated_at,session_id,session_segment_id,extra_attributes,bulk_pack_file_name) select id,reference_id,image_url,lat,lon,gps_accuracy,note,status,rejection_reason,captured_at,created_at,updated_at,session_id,session_segment_id,extra_attributes,$2 from ${source}`,[json,batch]);
 // Build repeat-observed trees from the latest approved observation; no token or payment records are created.
 await db.query(`insert into treetracker.tree(id,latest_capture_id,image_url,lat,lon,estimated_geometric_location,estimated_geographic_location,created_at,updated_at,attributes) select distinct on(tree_id) tree_id,id,image_url,lat,lon,ST_SetSRID(ST_MakePoint(lon::float8,lat::float8),4326),ST_SetSRID(ST_MakePoint(lon::float8,lat::float8),4326)::geography,$2::timestamptz,updated_at,extra_attributes from ${source} where tree_id is not null order by tree_id,captured_at desc`,[json,ago(20)]);
 await db.query(`insert into treetracker.capture(id,reference_id,tree_id,image_url,lat,lon,gps_accuracy,note,attributes,estimated_geometric_location,estimated_geographic_location,device_configuration_id,session_id,grower_account_id,planting_organization_id,captured_at,created_at,updated_at) select id,reference_id,tree_id,image_url,lat,lon,gps_accuracy::smallint,note,extra_attributes,ST_SetSRID(ST_MakePoint(lon::float8,lat::float8),4326),ST_SetSRID(ST_MakePoint(lon::float8,lat::float8),4326)::geography,device_configuration_id,session_id,grower_account_id,organization_id,captured_at,updated_at,updated_at from ${source} where status='approved'`,[json]);
 // This reviewer UUID explicitly represents a synthetic fixture actor, never a real Keycloak user.
 const reviewed=all.filter(r=>r.status!=='unprocessed').map(r=>({...r,audit_id:id('audit-'+r.id),request_id:id('request-'+r.session_id+'-'+r.status),hash:createHash('sha256').update(batch+':'+r.id).digest('hex')}));
 await db.query(`insert into field_data.capture_verification(id,request_id,request_hash,capture_id,organization_id,reviewer_id,decision,rejection_reason,annotations,previous_updated_at,created_at) select audit_id,request_id,hash,id,$2::uuid,$3::uuid,status,rejection_reason,jsonb_build_object('synthetic',true,'fixture_batch',$4::text,'actor','synthetic fixture generator'),created_at,reviewed_at from jsonb_to_recordset($1::jsonb) r(audit_id uuid,request_id uuid,hash text,id uuid,status text,rejection_reason text,created_at timestamptz,reviewed_at timestamptz)`,[JSON.stringify(reviewed),org,id('synthetic-reviewer'),batch]);
 const ids=all.map(r=>r.id);
 const counts=(await db.query(`select count(*)::int total,count(*) filter(where status='approved')::int approved,count(*) filter(where status='rejected')::int rejected,count(*) filter(where status='unprocessed')::int pending from field_data.raw_capture where id=any($1::uuid[])`,[ids])).rows[0];assert.deepEqual(counts,{total:720,approved:480,rejected:30,pending:210});
 assert.equal((await db.query(`select 1 from field_data.raw_capture r join field_data.session s on s.id=r.session_id join field_data.session_segment seg on seg.id=r.session_segment_id where r.id=any($1::uuid[]) and (r.captured_at<seg.starts_at or r.captured_at>seg.ends_at or r.created_at<r.captured_at or not ST_Covers(seg.convex_hull,ST_SetSRID(ST_MakePoint(r.lon::float8,r.lat::float8),4326)))`,[ids])).rowCount,0,'Invalid timing or route geometry');
 assert.equal((await db.query(`select 1 from treetracker.capture c join field_data.session s on s.id=c.session_id join stakeholder.project p on p.id=s.project_id join field_data.wallet_registration w on w.id=s.originating_wallet_registration_id where c.id=any($1::uuid[]) and (c.planting_organization_id<>p.organization_id or c.grower_account_id<>w.grower_account_id)`,[ids])).rowCount,0,'Incorrect ownership');
 assert.equal((await db.query('select count(*)::int n from treetracker.capture where id=any($1::uuid[])',[ids])).rows[0].n,480);
 assert.equal((await db.query('select count(*)::int n from field_data.session_segment where session_id=any($1::uuid[]) and ST_Area(convex_hull::geography)>0',[sessions])).rows[0].n,24);
 await db.query(apply?'COMMIT':'ROLLBACK');return {batch,committed:apply,organization:owner.org_name,projects:3,growers:6,sessions:24,trees:180,...counts};
 }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}}
module.exports={seed,batch};
if(require.main===module){const pool=require('../../dist/domain/router').createDomainPool();seed(pool,process.argv.includes('--apply'),process.argv.includes('--fcc')?'fcc':'esea').then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>pool.end());}
