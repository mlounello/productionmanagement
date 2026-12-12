-- READ-ONLY checks to run before approving proposal B3 (persistent participant sign-in).
-- Run in the Supabase SQL editor for the live project. Every statement is a SELECT.
-- Nothing here writes, locks for long, or changes anything. Do not paste results into
-- chat or docs: they contain account IDs and may contain email addresses.

-- 1) Does any account point at more than one person row?
--    Expected result: zero rows. Any row returned is a duplicate that B3 must resolve first.
select auth_user_id, count(*) as people_rows
from app_production_management.people
where auth_user_id is not null
group by auth_user_id
having count(*) > 1;

-- 2) Summary only (safe to share): how many accounts are linked, and how many are duplicated.
select
  count(*) filter (where auth_user_id is not null)                         as linked_people,
  count(distinct auth_user_id)                                             as distinct_accounts,
  count(*) filter (where auth_user_id is not null)
    - count(distinct auth_user_id)                                         as duplicate_links
from app_production_management.people;

-- 3) Do linked accounts have confirmed emails? (counts only)
select
  count(*)                                              as linked_accounts,
  count(*) filter (where u.email_confirmed_at is null)  as unconfirmed
from app_production_management.people p
join auth.users u on u.id = p.auth_user_id;

-- 4) Is the hosted project requiring email confirmation?
--    Not answerable by SQL. Check in the Supabase dashboard:
--    Authentication > Sign In / Providers > Email > "Confirm email".
