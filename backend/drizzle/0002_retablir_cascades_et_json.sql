-- 1. Lignes orphelines : le passage à PostgreSQL avait perdu les suppressions en cascade.
--    Ces lignes appartiennent à des documents, comptes ou formats déjà supprimés.
DELETE FROM "deliveries" d WHERE NOT EXISTS (SELECT 1 FROM "documents" x WHERE x."id" = d."document_id");--> statement-breakpoint
DELETE FROM "document_versions" v WHERE NOT EXISTS (SELECT 1 FROM "documents" x WHERE x."id" = v."document_id");--> statement-breakpoint
DELETE FROM "refresh_tokens" t WHERE NOT EXISTS (SELECT 1 FROM "users" x WHERE x."id" = t."user_id");--> statement-breakpoint
DELETE FROM "variant_suggestions" s WHERE NOT EXISTS (SELECT 1 FROM "doc_format_variants" x WHERE x."id" = s."variant_id");--> statement-breakpoint
-- 2. Colonnes jsonb encodées deux fois (une chaîne contenant du JSON) : rendre l'objet.
--    Metadata d'abord : la fusion de deux valeurs avait produit un tableau.
UPDATE "payment_orders" p SET "metadata" = COALESCE((
  SELECT jsonb_object_agg(kv.key, kv.value ORDER BY e.n)
  FROM jsonb_array_elements(p."metadata") WITH ORDINALITY AS e(v, n),
  LATERAL jsonb_each(CASE
    WHEN jsonb_typeof(e.v) = 'object' THEN e.v
    WHEN jsonb_typeof(e.v) = 'string' AND e.v #>> '{}' LIKE '{%' THEN (e.v #>> '{}')::jsonb
    ELSE '{}'::jsonb END) AS kv
), '{}'::jsonb) WHERE jsonb_typeof(p."metadata") = 'array';--> statement-breakpoint
UPDATE "payment_orders" SET "metadata" = ("metadata" #>> '{}')::jsonb WHERE jsonb_typeof("metadata") = 'string' AND ("metadata" #>> '{}' LIKE '{%' OR "metadata" #>> '{}' LIKE '["%' OR "metadata" #>> '{}' LIKE '[{%' OR "metadata" #>> '{}' = '[]');--> statement-breakpoint
UPDATE "payment_orders" SET "webhook_payload" = ("webhook_payload" #>> '{}')::jsonb WHERE jsonb_typeof("webhook_payload") = 'string' AND ("webhook_payload" #>> '{}' LIKE '{%' OR "webhook_payload" #>> '{}' LIKE '["%' OR "webhook_payload" #>> '{}' LIKE '[{%' OR "webhook_payload" #>> '{}' = '[]');--> statement-breakpoint
UPDATE "webhook_deliveries" SET "payload" = ("payload" #>> '{}')::jsonb WHERE jsonb_typeof("payload") = 'string' AND ("payload" #>> '{}' LIKE '{%' OR "payload" #>> '{}' LIKE '["%' OR "payload" #>> '{}' LIKE '[{%' OR "payload" #>> '{}' = '[]');--> statement-breakpoint
UPDATE "documents" SET "data" = ("data" #>> '{}')::jsonb WHERE jsonb_typeof("data") = 'string' AND ("data" #>> '{}' LIKE '{%' OR "data" #>> '{}' LIKE '["%' OR "data" #>> '{}' LIKE '[{%' OR "data" #>> '{}' = '[]');--> statement-breakpoint
UPDATE "doc_format_variants" SET "spec" = ("spec" #>> '{}')::jsonb WHERE jsonb_typeof("spec") = 'string' AND ("spec" #>> '{}' LIKE '{%' OR "spec" #>> '{}' LIKE '["%' OR "spec" #>> '{}' LIKE '[{%' OR "spec" #>> '{}' = '[]');--> statement-breakpoint
UPDATE "document_types" SET "regions" = ("regions" #>> '{}')::jsonb WHERE jsonb_typeof("regions") = 'string' AND ("regions" #>> '{}' LIKE '{%' OR "regions" #>> '{}' LIKE '["%' OR "regions" #>> '{}' LIKE '[{%' OR "regions" #>> '{}' = '[]');--> statement-breakpoint
UPDATE "document_types" SET "countries" = ("countries" #>> '{}')::jsonb WHERE jsonb_typeof("countries") = 'string' AND ("countries" #>> '{}' LIKE '{%' OR "countries" #>> '{}' LIKE '["%' OR "countries" #>> '{}' LIKE '[{%' OR "countries" #>> '{}' = '[]');--> statement-breakpoint
UPDATE "document_types" SET "fields" = ("fields" #>> '{}')::jsonb WHERE jsonb_typeof("fields") = 'string' AND ("fields" #>> '{}' LIKE '{%' OR "fields" #>> '{}' LIKE '["%' OR "fields" #>> '{}' LIKE '[{%' OR "fields" #>> '{}' = '[]');--> statement-breakpoint
UPDATE "document_types" SET "template_config" = ("template_config" #>> '{}')::jsonb WHERE jsonb_typeof("template_config") = 'string' AND ("template_config" #>> '{}' LIKE '{%' OR "template_config" #>> '{}' LIKE '["%' OR "template_config" #>> '{}' LIKE '[{%' OR "template_config" #>> '{}' = '[]');--> statement-breakpoint
-- 3. Pack gratuit créé par erreur à la place de la transaction « Crédits initiaux » de l'admin.
UPDATE "credit_packages" SET "is_active" = false WHERE "name" = 'Crédits initiaux' AND "price" = 0;--> statement-breakpoint
-- 4. Suppressions en cascade.
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variant_suggestions" ADD CONSTRAINT "variant_suggestions_variant_id_doc_format_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."doc_format_variants"("id") ON DELETE cascade ON UPDATE no action;
