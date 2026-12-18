CREATE OR REPLACE FUNCTION public.is_sensitive_document(p_is_secure boolean, p_category text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  with normalized as (
    select btrim(regexp_replace(lower(coalesce(p_category, '')), '[^a-z0-9]+', ' ', 'g')) as cat
  ),
  vocabulary as (
    select array[
      -- the original seventeen
      'legal', 'medical', 'health', 'financial', 'finance', 'tax', 'taxes', 'insurance',
      'passport', 'passports', 'id', 'identity', 'visa', 'bank', 'banking', 'will', 'estate',
      -- identity and status
      'ssn', 'birth', 'marriage', 'divorce', 'citizenship', 'naturalization', 'immigration',
      'custody', 'guardianship', 'attorney',
      -- money
      'mortgage', 'deed', 'loan', 'payroll', 'salary', 'pension', 'retirement',
      'investment', 'brokerage',
      -- health
      'prescription', 'diagnosis', 'therapy', 'psychiatric', 'medicare', 'medicaid',
      'license', 'licence'
    ]::text[] as words,
    array['social security', 'green card', 'credit card']::text[] as phrases
  )
  select coalesce(p_is_secure, false)
     or exists (
          select 1 from normalized n, vocabulary v
          where n.cat <> ''
            and exists (select 1 from unnest(v.phrases) as phrase where position(phrase in n.cat) > 0)
        )
     or exists (
          select 1
          from normalized n, vocabulary v,
               unnest(string_to_array(n.cat, ' ')) as token
          where token <> ''
            and (
              token = any(v.words)
              -- One trailing "s", so "Wills" reaches "will" — but "Kids" only
              -- ever reaches "kid", never the bare "id".
              or (length(token) > 1 and right(token, 1) = 's'
                  and left(token, length(token) - 1) = any(v.words))
            )
        );
$function$

