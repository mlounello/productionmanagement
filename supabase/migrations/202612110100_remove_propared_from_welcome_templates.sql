begin;

update app_production_management.email_templates
set body_template = replace(
  body_template,
  '<p><a href="{{propared_rolegroup_link}}">Open your Propared Production Book</a></p>',
  ''
), updated_at = now()
where id = '83a40ebd-f4d3-463a-8224-a08dfc70902a'
  and body_template like '%{{propared_rolegroup_link}}%';

update app_production_management.email_templates
set name = case when name = 'Propared Welcome' then 'Production onboarding welcome' else name end,
    body_template = replace(
      regexp_replace(
        body_template,
        $old$<p>One of the key tools we’ll use throughout this process is <strong>Propared</strong>.*?<h2>Complete Your Production Profile</h2>$old$,
        '<h2>Complete Your Production Profile</h2>'
      ),
      'getting started with Propared, your Production Management profile, or any of the links in this message',
      'getting started or completing your Production Profile'
    ),
    updated_at = now()
where id = '17da3cf5-4913-48a9-b46b-573c569b5a83'
  and body_template like '%{{propared_rolegroup_link}}%';

commit;
