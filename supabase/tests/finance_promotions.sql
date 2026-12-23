\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-000000000801','promo-owner@example.invalid'),
 ('00000000-0000-0000-0000-000000000802','promo-client@example.invalid');
insert into auth.sessions(id,user_id) values
 ('00000000-0000-0000-0000-000000000810','00000000-0000-0000-0000-000000000801'),
 ('00000000-0000-0000-0000-000000000811','00000000-0000-0000-0000-000000000802');
insert into public.finance_profiles values
 ('00000000-0000-0000-0000-000000000801','owner',true),
 ('00000000-0000-0000-0000-000000000802','client',true);
insert into finance_private.owner_verifications values
 ('00000000-0000-0000-0000-000000000801','00000000-0000-0000-0000-000000000810',now()+interval '1 hour');
insert into public.finance_clients(customer_code,name,auth_user_id) values
 ('PROMO001','Promotion Test','00000000-0000-0000-0000-000000000802');
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000801","session_id":"00000000-0000-0000-0000-000000000810"}',false);
set local role authenticated;
insert into public.finance_promotions(title,image_data_url,is_active) values
 ('Visible','data:image/png;base64,AAAAAAAAAAAAAAAA',true),
 ('Hidden','data:image/png;base64,AAAAAAAAAAAAAAAA',false);
do $$ begin
 if (select count(*) from public.finance_promotions) <> 2 then raise exception 'Owner cannot manage promotions'; end if;
end $$;
reset role;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000802","session_id":"00000000-0000-0000-0000-000000000811"}',false);
set local role authenticated;
do $$ begin
 if (select count(*) from public.finance_promotions) <> 1 then raise exception 'Client must see active promotions only'; end if;
 begin
  insert into public.finance_promotions(title,image_data_url) values ('Unauthorized','data:image/png;base64,AAAAAAAAAAAAAAAA');
  raise exception 'Client may not create promotions';
 exception when insufficient_privilege then null;
 end;
 update public.finance_promotions set title='Unauthorized';
 if found then raise exception 'Client may not update promotions'; end if;
 delete from public.finance_promotions;
 if found then raise exception 'Client may not delete promotions'; end if;
end $$;
reset role;
delete from auth.sessions where id='00000000-0000-0000-0000-000000000811';
set local role authenticated;
do $$ begin
 if exists(select 1 from public.finance_promotions) then raise exception 'Revoked session can read promotions'; end if;
end $$;
reset role;
rollback;
