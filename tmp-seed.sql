-- Made-up data for a local look at /admin. Nothing here is real.
select setseed(0.42);
create or replace function pg_temp.ok(t timestamptz) returns boolean language sql as $$ select t < now() and not (t >= '2026-12-24 14:18Z' and t < '2026-12-25 06:15Z') $$;
create or replace function pg_temp.hr() returns interval language sql volatile as $$ select ((( (random()+random()+random())/3*22 + 5)::numeric % 24)::float * interval '1 hour') $$;
create or replace function pg_temp.pick(a text[]) returns text language sql volatile as $$ select a[1+floor(random()*array_length(a,1))::int] $$;
create or replace function pg_temp.pickw(a text[]) returns text language sql volatile as $$ select a[1+floor(random()*random()*array_length(a,1))::int] $$;
create temp table d as select g::date as day, (g::date - date '2026-09-09')::int as i,
  greatest(0.25, (0.5 + (g::date - date '2026-09-09')/110.0) * (case extract(dow from g) when 5 then 1.5 when 4 then 1.25 when 6 then 1.1 else 0.85 end) * (0.75+random()*0.5) * (case when g::date in ('2026-11-22','2026-12-12','2026-12-18') then 2.7 else 1 end)) as k
  from generate_series(date '2026-09-09', (now() at time zone 'Asia/Riyadh')::date, interval '1 day') g;
-- accounts
insert into users(username,password_hash,created_at,email,email_verified_at)
 select 'fan_'||row_number() over (order by t), 'x', t, 'fan'||row_number() over (order by t)||'@example.test', case when random()<0.78 then t + interval '3 minutes' end
 from (select (day::timestamp + pg_temp.hr()) at time zone 'Asia/Riyadh' t from d, generate_series(1,(k*7)::int)) x where pg_temp.ok(t);
insert into oauth_identities(provider,provider_user_id,user_id,linked_at) select 'google','g'||username,id,created_at from users where username like 'fan_%' and random()<0.45;
create temp table u as select id, created_at, row_number() over (order by created_at) n from users where username like 'fan_%';
create index on u(n);
-- designs
insert into designs(title,template_id,template_version,palette,cells,created_at,updated_at,owner_id,is_public,like_score,view_count,remixed_from)
 select pg_temp.pick(array['Green wave','The falcon','One nation','Derby night','Red sea of flags','Our story','The twelfth player','Golden generation','Crown of the east','Roar']), pg_temp.pick(array['kingdom-arena','single-kop-40k','grand-oval-76k','generic-bowl-60k']),1,'["#0b7a3b","#ffffff"]'::jsonb,'\x1f8b'::bytea,t,t,
  (select id from u where created_at<=x.t order by created_at desc offset floor(random()*random()*40)::int limit 1), random()<0.34, (random()*12)::int, (random()*random()*400)::int, null
 from (select (day::timestamp + pg_temp.hr()) at time zone 'Asia/Riyadh' t from d, generate_series(1,(k*9)::int)) x where pg_temp.ok(t);
delete from designs where owner_id is null and not is_template and cells='\x1f8b'::bytea;
create temp table dd as select id, created_at, is_public from designs where cells='\x1f8b'::bytea;
update designs set remixed_from=(select id from dd where is_public limit 1) where id in (select id from dd where random()<0.12);
insert into design_votes select dd.id,u.id,1,dd.created_at+interval '2 hours' from dd join u on random()<0.004 where dd.is_public and pg_temp.ok(dd.created_at+interval '2 hours') on conflict do nothing;
insert into comments(design_id,author_id,body,created_at) select dd.id,u.id,'Made-up comment',dd.created_at+interval '1 hour' from dd join u on random()<0.0015 where dd.is_public and pg_temp.ok(dd.created_at+interval '1 hour');
insert into follows select a.id,b.id,greatest(a.created_at,b.created_at)+interval '1 hour' from u a join u b on a.id<>b.id and random()<0.0012 where pg_temp.ok(greatest(a.created_at,b.created_at)+interval '1 hour') on conflict do nothing;
insert into design_photos(design_id,image,width,height,created_at,is_verified) select id,'\xffd8ff'::bytea,800,600,created_at+interval '5 hours',random()<0.7 from dd where is_public and random()<0.08 and pg_temp.ok(created_at+interval '5 hours');
insert into design_shares(design_id,platform,kind,created_at) select id,pg_temp.pickw(array['whatsapp','x','copy','webshare','snapchat','telegram','instagram']),'share',created_at+interval '20 minutes' from dd, generate_series(1,2) where random()<0.5 and pg_temp.ok(created_at+interval '20 minutes');
insert into design_shares(design_id,platform,kind,created_at) select design_id,platform,'open',created_at+interval '10 minutes' from design_shares, generate_series(1,3) where kind='share' and random()<0.55 and pg_temp.ok(created_at+interval '10 minutes');
-- page views: people and bots
insert into visits(visitor_key,source,referrer_host,utm_source,utm_medium,utm_campaign,path,device,browser,os,lang,country,is_bot,created_at)
 select null, s, case s when 'search' then pg_temp.pickw(array['google.com','bing.com','duckduckgo.com']) when 'social' then pg_temp.pickw(array['t.co','instagram.com','tiktok.com','reddit.com']) when 'referral' then pg_temp.pickw(array['itch.io','kooora.com','saudi-fans.example']) when 'ai' then 'chatgpt.com' end,
  case s when 'campaign' then pg_temp.pickw(array['x','tiktok','snapchat']) when 'shared' then pg_temp.pickw(array['whatsapp','x','copy']) end, case s when 'campaign' then 'post' when 'shared' then 'share' end, case s when 'campaign' then pg_temp.pickw(array['derby-video','launch','reveal-1']) end,
  pg_temp.pickw(array['/','/app','/community','/ar','/pro','/projects','/clubs','/templates','/events','/ar/community','/account']), pg_temp.pickw(array['mobile','desktop','tablet']), pg_temp.pickw(array['Safari','Chrome','Instagram in-app','Samsung Internet','Edge','Firefox']), pg_temp.pickw(array['iOS','Android','Windows','macOS']), pg_temp.pickw(array['ar','en','es','fr','tr','id']), pg_temp.pickw(array['SA','EG','AE','GB','KW','MA','ID','TR','ES']), false, t
 from (select pg_temp.pickw(array['internal','direct','social','search','shared','campaign','referral','ai']) s, (day::timestamp + pg_temp.hr()) at time zone 'Asia/Riyadh' t from d, generate_series(1,(k*260)::int)) x where pg_temp.ok(t);
insert into visits(source,path,device,browser,lang,is_bot,created_at,bot_name)
 select 'direct', pg_temp.pickw(array['/','/community','/robots.txt','/sitemap.xml','/ar']),'other','other','',true,t, case when t > '2026-12-20Z' then pg_temp.pickw(array['Googlebot','GPTBot','Bingbot','WhatsApp preview','AhrefsBot','ClaudeBot','X preview','Other bot']) end
 from (select (day::timestamp + random()*interval '24 hours') at time zone 'Asia/Riyadh' t from d, generate_series(1,((0.6+random()*0.8)*190 + case when day in ('2026-11-03','2026-12-08') then 900 else 0 end)::int)) x where pg_temp.ok(t);
insert into visits_daily(day,visitors,bots) select (created_at at time zone 'UTC')::date, greatest(1,(count(*) filter (where not is_bot)*(0.36+random()*0.1))::int), case when (created_at at time zone 'UTC')::date >= '2026-12-22' then (count(*) filter (where is_bot)*0.2)::int end from visits group by 1 on conflict (day) do update set visitors=excluded.visitors, bots=excluded.bots;
update visits set visitor_key = 'k'||floor(random()*170) where created_at > now() - interval '2 days';
-- editor steps
insert into events(session_id,name,created_at) select md5(random()::text||i||n), 'landed', t from (select i,n,(day::timestamp + pg_temp.hr()) at time zone 'Asia/Riyadh' t from d, generate_series(1,(k*38)::int) n) x where pg_temp.ok(t);
insert into events(session_id,name,created_at) select session_id, s.name, created_at + interval '4 minutes' from events e, (values ('project_created',0.62),('paint_first',0.55),('view_3d',0.44),('save_clicked',0.3),('signed_up',0.11),('published',0.08),('exported',0.06),('post_opened',0.17),('shared',0.09),('guide_started',0.4),('guide_done',0.12),('ai_cta',0.2),('pro_viewed',0.07)) s(name,p) where e.name='landed' and random()<s.p and pg_temp.ok(created_at + interval '4 minutes');
-- AI
insert into ai_events(user_id,at,mode,outcome,reason,model,latency_ms,tokens_in,tokens_out,tokens_thought,tokens_cached,calls,cost_micros,detail)
 select (select id from u order by n desc offset floor(random()*200)::int limit 1), t, m, o, case when o='busy' then pg_temp.pickw(array['overloaded','timeout','rate_limited','bad_output']) end, case when o in ('model','busy') then 'demo-model' end, (4000+random()*22000)::int, 5200, 1900, 700, 2000, 1, case when o='model' then (9000+random()*60000)::int end, case when o='busy' then 'HTTP 503: the model is overloaded (made up)' end
 from (select pg_temp.pickw(array['std','super','polish','photo','critique','cutout','chat']) m, (array['model','model','model','model','model','model','quick','quick','busy','quota','cache','blocked'])[1+floor(random()*12)::int] o, (day::timestamp + pg_temp.hr()) at time zone 'Asia/Riyadh' t from d, generate_series(1,(k*22)::int) where i>35) x where pg_temp.ok(t);
-- money
insert into pro_orders(user_id,amount,days,lang,test_mode,status,created_at,paid_at,product,method)
 select (select id from u where created_at<=x.t order by random() limit 1), a, dys, 'ar', false, 'paid', t, t+interval '2 minutes', p, 'creditcard'
 from (select t, p, case p when 'monthly' then 1900 when 'match' then 900 else 14900 end a, case p when 'monthly' then 30 when 'match' then 3 else 365 end dys from (select pg_temp.pickw(array['monthly','match','year']) p, (day::timestamp + pg_temp.hr()) at time zone 'Asia/Riyadh' t from d, generate_series(1,(k*random()*3.2)::int) where day>='2026-11-24') y) x where pg_temp.ok(t);
update pro_orders set status='refunded', refunded=amount, refunded_at=paid_at+interval '26 hours' where random()<0.05 and pg_temp.ok(paid_at+interval '26 hours');
insert into pro_passes(user_id,plan,starts_at,ends_at,source,payment_id,created_at) select user_id,'monthly',paid_at,paid_at+days*interval '1 day','payment','demo-'||id,paid_at from pro_orders where status='paid' and user_id is not null;
insert into pro_passes(user_id,plan,starts_at,ends_at,source,created_at) select id,'gift',created_at+interval '1 hour',created_at+interval '169 hours','gift',created_at+interval '1 hour' from u where created_at>'2026-11-22Z' and random()<0.3 and pg_temp.ok(created_at+interval '1 hour');
insert into pro_gifts(user_id,offered_at,accepted_at,seen_at,pass_id) select p.user_id,p.created_at,p.created_at,p.created_at,p.id from pro_passes p where p.source='gift' on conflict do nothing;
insert into pro_passes(user_id,plan,starts_at,ends_at,source,created_at) select id,'monthly',t,t+interval '30 days','admin',t from (select id, timestamptz '2026-12-10 12:00Z'+n*interval '7 hours' t from u where n%97=0) x where pg_temp.ok(t);
insert into pro_refund_requests(order_id,user_id,note,created_at) select id,user_id,'Bought it by mistake (made up)',paid_at+interval '5 hours' from pro_orders where status='paid' and paid_at>now()-interval '9 days' and pg_temp.ok(paid_at+interval '5 hours') order by random() limit 2;
-- inbox
insert into feedback(kind,message,email,created_at,handled) select pg_temp.pick(array['idea','bug','other']), pg_temp.pick(array['Please add my club''s stadium.','The export was exactly what our capo needed.','The 3D view is slow on my old phone.','Can two people paint the same tifo?']), 'fan@example.test', t, t<now()-interval '6 days' from (select (day::timestamp + pg_temp.hr()) at time zone 'Asia/Riyadh' t from d where random()<0.4) x where pg_temp.ok(t);
insert into leads(name,email,organization,org_type,message,created_at,handled) select 'Sara Example','club@example.test','Example FC','club','We want a tifo for the derby.',t,t<now()-interval '10 days' from (select (day::timestamp + pg_temp.hr()) at time zone 'Asia/Riyadh' t from d where random()<0.12) x where pg_temp.ok(t);
insert into moderation_reports(target_type,target_id,reason,created_at,status) select 'design',(select id from dd where is_public order by random() limit 1),'Not a tifo (made up)',t,case when t<now()-interval '5 days' then 'reviewed' else 'open' end from (select (day::timestamp + pg_temp.hr()) at time zone 'Asia/Riyadh' t from d where random()<0.15) x where pg_temp.ok(t);
-- health
insert into soc_events(minute,kind,source,route,subject,count) select date_trunc('minute',t), k, substr(md5(random()::text),1,12), pg_temp.pick(array['/api/auth/login','/.env','/wp-login.php','/api/designs']), '', 1+floor(random()*4)::int from (select pg_temp.pickw(array['scanner_probe','rate_limited','login_failed','login_ok','code_failed','oversized_body','server_error','reset_requested']) k, (day::timestamp + random()*interval '24 hours') at time zone 'Asia/Riyadh' t from generate_series(current_date-29,current_date,interval '1 day') day, generate_series(1,45)) x where pg_temp.ok(t);
analyze;
select 'users',count(*) from users union all select 'visits',count(*) from visits union all select 'orders',count(*) from pro_orders union all select 'designs',count(*) from designs union all select 'ai',count(*) from ai_events;
