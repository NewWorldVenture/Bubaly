--
-- PostgreSQL database dump
--

\restrict uwmOVggGQPZVksNQLTfVdZxoE7rLB9OISxmKLpfqtxIgQ7Hpa0zCNqmCLze5Iu9

-- Dumped from database version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)
-- Dumped by pg_dump version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)




--
-- Name: marketplace_handoffs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.marketplace_handoffs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    family_id uuid NOT NULL,
    listing_id uuid,
    proposed_by uuid,
    proposer_role text DEFAULT 'seller'::text NOT NULL,
    meet_at timestamp with time zone,
    location_label text,
    location_kind text DEFAULT 'public_spot'::text NOT NULL,
    status text DEFAULT 'proposed'::text NOT NULL,
    confirm_code text,
    confirmed_at timestamp with time zone,
    completed_at timestamp with time zone,
    calendar_event_id uuid,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT marketplace_handoffs_location_kind_check CHECK ((location_kind = ANY (ARRAY['public_spot'::text, 'seller_place'::text, 'buyer_place'::text, 'other'::text]))),
    CONSTRAINT marketplace_handoffs_proposer_role_check CHECK ((proposer_role = ANY (ARRAY['buyer'::text, 'seller'::text]))),
    CONSTRAINT marketplace_handoffs_status_check CHECK ((status = ANY (ARRAY['proposed'::text, 'confirmed'::text, 'completed'::text, 'cancelled'::text])))
);


ALTER TABLE public.marketplace_handoffs OWNER TO postgres;

--
-- Name: marketplace_reports; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.marketplace_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    family_id uuid NOT NULL,
    listing_id uuid NOT NULL,
    reporter_member uuid,
    reason text DEFAULT 'other'::text NOT NULL,
    details text,
    status text DEFAULT 'open'::text NOT NULL,
    resolution text,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT marketplace_reports_reason_check CHECK ((reason = ANY (ARRAY['prohibited'::text, 'scam'::text, 'miscategorized'::text, 'offensive'::text, 'spam'::text, 'duplicate'::text, 'other'::text]))),
    CONSTRAINT marketplace_reports_status_check CHECK ((status = ANY (ARRAY['open'::text, 'reviewing'::text, 'actioned'::text, 'dismissed'::text])))
);


ALTER TABLE public.marketplace_reports OWNER TO postgres;

--
-- Name: marketplace_handoffs marketplace_handoffs_order_id_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.marketplace_handoffs
    ADD CONSTRAINT marketplace_handoffs_order_id_key UNIQUE (order_id);


--
-- Name: marketplace_handoffs marketplace_handoffs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.marketplace_handoffs
    ADD CONSTRAINT marketplace_handoffs_pkey PRIMARY KEY (id);


--
-- Name: marketplace_reports marketplace_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.marketplace_reports
    ADD CONSTRAINT marketplace_reports_pkey PRIMARY KEY (id);


--
-- Name: idx_marketplace_reports_family_id; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_marketplace_reports_family_id ON public.marketplace_reports USING btree (family_id);


--
-- Name: idx_mkt_handoffs_family; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_mkt_handoffs_family ON public.marketplace_handoffs USING btree (family_id, status);


--
-- Name: idx_mkt_handoffs_meet; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_mkt_handoffs_meet ON public.marketplace_handoffs USING btree (meet_at) WHERE (status = ANY (ARRAY['proposed'::text, 'confirmed'::text]));


--
-- Name: idx_mkt_handoffs_order; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_mkt_handoffs_order ON public.marketplace_handoffs USING btree (order_id);


--
-- Name: idx_mkt_reports_listing; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_mkt_reports_listing ON public.marketplace_reports USING btree (listing_id);


--
-- Name: idx_mkt_reports_status; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_mkt_reports_status ON public.marketplace_reports USING btree (status, created_at DESC);


--
-- Name: uq_mkt_reports_open; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX uq_mkt_reports_open ON public.marketplace_reports USING btree (listing_id, reporter_member) WHERE (status = ANY (ARRAY['open'::text, 'reviewing'::text]));


--
-- Name: marketplace_handoffs trg_marketplace_handoffs_order_id_family; Type: TRIGGER; Schema: public; Owner: postgres
--



--
-- Name: marketplace_handoffs trg_mkt_handoffs_updated_at; Type: TRIGGER; Schema: public; Owner: postgres
--



--
-- Name: marketplace_reports trg_mkt_reports_updated_at; Type: TRIGGER; Schema: public; Owner: postgres
--



--
-- Name: marketplace_handoffs marketplace_handoffs_calendar_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--



--
-- Name: marketplace_handoffs marketplace_handoffs_family_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--



--
-- Name: marketplace_handoffs marketplace_handoffs_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--



--
-- Name: marketplace_handoffs marketplace_handoffs_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--



--
-- Name: marketplace_handoffs marketplace_handoffs_proposed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--



--
-- Name: marketplace_reports marketplace_reports_family_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--



--
-- Name: marketplace_reports marketplace_reports_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--



--
-- Name: marketplace_reports marketplace_reports_reporter_member_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--



--
-- Name: marketplace_reports marketplace_reports_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--



--
-- Name: marketplace_handoffs; Type: ROW SECURITY; Schema: public; Owner: postgres
--


--
-- Name: marketplace_reports; Type: ROW SECURITY; Schema: public; Owner: postgres
--


--
-- Name: marketplace_handoffs mkt_handoff_delete; Type: POLICY; Schema: public; Owner: postgres
--



--
-- Name: marketplace_handoffs mkt_handoff_insert; Type: POLICY; Schema: public; Owner: postgres
--



--
-- Name: marketplace_handoffs mkt_handoff_select; Type: POLICY; Schema: public; Owner: postgres
--



--
-- Name: marketplace_handoffs mkt_handoff_update; Type: POLICY; Schema: public; Owner: postgres
--



--
-- Name: marketplace_reports mkt_reports_insert; Type: POLICY; Schema: public; Owner: postgres
--



--
-- Name: marketplace_reports mkt_reports_select; Type: POLICY; Schema: public; Owner: postgres
--



--
-- Name: TABLE marketplace_handoffs; Type: ACL; Schema: public; Owner: postgres
--



--
-- Name: TABLE marketplace_reports; Type: ACL; Schema: public; Owner: postgres
--



--
-- PostgreSQL database dump complete
--

\unrestrict uwmOVggGQPZVksNQLTfVdZxoE7rLB9OISxmKLpfqtxIgQ7Hpa0zCNqmCLze5Iu9


CREATE OR REPLACE FUNCTION public.is_marketplace_circle_member(p_circle_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1
    from public.marketplace_circle_members m
    where m.circle_id = p_circle_id
      and public.is_family_member(m.family_id)
  );
$function$

;
CREATE OR REPLACE FUNCTION public.is_marketplace_circle_family_member(p_circle_id uuid, p_family_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public.is_family_member(p_family_id)
    and exists (
      select 1
      from public.marketplace_circle_members m
      where m.circle_id = p_circle_id
        and m.family_id = p_family_id
    );
$function$

;
create schema if not exists messaging_private;
create or replace function messaging_private.can_access_message_notice(p_notice_id uuid) returns boolean language sql stable as $$ select false $$;
create or replace function messaging_private.can_access_message_notice(p_family_id uuid, p_key text) returns boolean language sql stable as $$ select false $$;
grant usage on schema messaging_private to authenticated;
grant execute on all functions in schema messaging_private to authenticated;
