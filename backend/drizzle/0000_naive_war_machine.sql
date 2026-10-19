CREATE TABLE "agents" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"role" text NOT NULL,
	"system_prompt" text NOT NULL,
	"provider_id" integer,
	"model" text,
	"temperature" real DEFAULT 0.7 NOT NULL,
	"max_tokens" integer DEFAULT 2048 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"tenant_id" integer,
	CONSTRAINT "agents_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "api_keys" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" integer NOT NULL,
	"name" text NOT NULL,
	"key_prefix" text NOT NULL,
	"key_hash" text NOT NULL,
	"last_used_at" timestamp,
	"revoked_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "api_keys_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer,
	"action" text NOT NULL,
	"target_type" text,
	"target_id" integer,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ip_address" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"tenant_id" integer
);
--> statement-breakpoint
CREATE TABLE "credit_packages" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"credits" real NOT NULL,
	"price" real NOT NULL,
	"badge" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"tenant_id" integer
);
--> statement-breakpoint
CREATE TABLE "currencies" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"symbol" text NOT NULL,
	"position" text DEFAULT 'after' NOT NULL,
	"decimal_digits" integer DEFAULT 2 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"tenant_id" integer
);
--> statement-breakpoint
CREATE TABLE "deliveries" (
	"id" serial PRIMARY KEY NOT NULL,
	"document_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"format_variant_id" integer,
	"accepted" boolean,
	"rejection_reason" text,
	"details" text,
	"feedback_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"reminded_at" timestamp,
	"tenant_id" integer
);
--> statement-breakpoint
CREATE TABLE "doc_format_variants" (
	"id" serial PRIMARY KEY NOT NULL,
	"document_type_id" integer NOT NULL,
	"country" text,
	"region" text,
	"institution_kind" text DEFAULT 'generic' NOT NULL,
	"spec" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"verified" boolean DEFAULT false NOT NULL,
	"source_url" text,
	"notes" text DEFAULT '' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"tenant_id" integer
);
--> statement-breakpoint
CREATE TABLE "document_types" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"slug" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"category" text DEFAULT 'administratif' NOT NULL,
	"icon" text DEFAULT '📄' NOT NULL,
	"regions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"countries" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"credits_cost" real DEFAULT 5 NOT NULL,
	"fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"system_prompt" text DEFAULT '' NOT NULL,
	"output_format" text DEFAULT 'markdown' NOT NULL,
	"language" text DEFAULT 'fr' NOT NULL,
	"writer_agent_id" integer,
	"reviewer_agent_id" integer,
	"localizer_agent_id" integer,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"template" text DEFAULT 'letter' NOT NULL,
	"template_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"tenant_id" integer,
	CONSTRAINT "document_types_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "document_versions" (
	"id" serial PRIMARY KEY NOT NULL,
	"document_id" integer NOT NULL,
	"tenant_id" integer,
	"version" integer NOT NULL,
	"content" text,
	"conformity_score" real,
	"format_variant_id" integer,
	"source" text DEFAULT 'generated' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"document_type_id" integer,
	"title" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"country" text,
	"region" text,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"content" text,
	"language" text DEFAULT 'fr' NOT NULL,
	"credits_charged" real DEFAULT 0 NOT NULL,
	"error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"conformity_score" real,
	"format_variant_id" integer,
	"delivered_at" timestamp,
	"renewed_at" timestamp,
	"archived_at" timestamp,
	"expires_at" timestamp,
	"version" integer DEFAULT 0 NOT NULL,
	"tenant_id" integer
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"type" text NOT NULL,
	"ref_key" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"read_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"tenant_id" integer,
	CONSTRAINT "notifications_user_ref_unique" UNIQUE("user_id","ref_key")
);
--> statement-breakpoint
CREATE TABLE "payment_orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"package_id" integer NOT NULL,
	"kpay_payment_id" text,
	"kpay_tid" text,
	"kpay_retailer_id" text,
	"amount" real NOT NULL,
	"currency" text NOT NULL,
	"phone_number" text,
	"customer_name" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"webhook_received_at" timestamp,
	"webhook_payload" jsonb,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"paid_at" timestamp,
	"tenant_id" integer,
	CONSTRAINT "payment_orders_kpay_payment_id_unique" UNIQUE("kpay_payment_id")
);
--> statement-breakpoint
CREATE TABLE "providers" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"base_url" text,
	"api_key" text NOT NULL,
	"default_model" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"tenant_id" integer
);
--> statement-breakpoint
CREATE TABLE "refresh_tokens" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "refresh_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "rework_refusals" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"document_id" integer,
	"document_type_id" integer,
	"instruction" text NOT NULL,
	"reason" text NOT NULL,
	"model" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"tenant_id" integer
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"tenant_id" integer
);
--> statement-breakpoint
CREATE TABLE "tenant_users" (
	"tenant_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_users_pk" UNIQUE("tenant_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"plan" text DEFAULT 'trial' NOT NULL,
	"status" text DEFAULT 'trial' NOT NULL,
	"quota_documents_month" integer DEFAULT 200 NOT NULL,
	"quota_credits_month" integer DEFAULT 2000 NOT NULL,
	"stripe_customer_id" text,
	"webhook_url" text,
	"webhook_secret" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "tenants_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"amount" real NOT NULL,
	"type" text NOT NULL,
	"reference" text,
	"description" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"tenant_id" integer
);
--> statement-breakpoint
CREATE TABLE "usage_counters" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" integer NOT NULL,
	"period" text NOT NULL,
	"documents_used" integer DEFAULT 0 NOT NULL,
	"rework_used" integer DEFAULT 0 NOT NULL,
	"credits_used" real DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "usage_counters_tenant_period_unique" UNIQUE("tenant_id","period")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" text DEFAULT 'user' NOT NULL,
	"credits" real DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"last_login_at" timestamp,
	"profile" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"blocked_at" timestamp,
	"block_reason" text,
	"rework_warned_at" timestamp,
	"rework_grace_count" integer DEFAULT 0 NOT NULL,
	"token_version" integer DEFAULT 1 NOT NULL,
	"failed_login_attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp,
	"tenant_id" integer,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "variant_suggestions" (
	"id" serial PRIMARY KEY NOT NULL,
	"variant_id" integer NOT NULL,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"applied_by" integer NOT NULL,
	"applied_at" timestamp DEFAULT now() NOT NULL,
	"tenant_id" integer
);
--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" integer NOT NULL,
	"event" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_attempt_at" timestamp,
	"last_error" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_agents_tenant" ON "agents" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_api_keys_tenant" ON "api_keys" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_api_keys_prefix" ON "api_keys" USING btree ("key_prefix");--> statement-breakpoint
CREATE INDEX "idx_audit_logs_user" ON "audit_logs" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_audit_logs_action" ON "audit_logs" USING btree ("action");--> statement-breakpoint
CREATE INDEX "idx_audit_logs_created" ON "audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_audit_logs_tenant" ON "audit_logs" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_credit_packages_tenant" ON "credit_packages" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_currencies_tenant" ON "currencies" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_deliveries_document" ON "deliveries" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "idx_deliveries_user" ON "deliveries" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_deliveries_variant" ON "deliveries" USING btree ("format_variant_id");--> statement-breakpoint
CREATE INDEX "idx_deliveries_tenant" ON "deliveries" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_format_variants_type" ON "doc_format_variants" USING btree ("document_type_id");--> statement-breakpoint
CREATE INDEX "idx_format_variants_country" ON "doc_format_variants" USING btree ("country");--> statement-breakpoint
CREATE INDEX "idx_doc_format_variants_tenant" ON "doc_format_variants" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_document_types_tenant" ON "document_types" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_doc_versions_document" ON "document_versions" USING btree ("document_id","version");--> statement-breakpoint
CREATE INDEX "idx_document_versions_tenant" ON "document_versions" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_documents_user" ON "documents" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_documents_type" ON "documents" USING btree ("document_type_id");--> statement-breakpoint
CREATE INDEX "idx_documents_tenant" ON "documents" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_notifications_user_created" ON "notifications" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_notifications_tenant" ON "notifications" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_payment_orders_kpay_id" ON "payment_orders" USING btree ("kpay_payment_id");--> statement-breakpoint
CREATE INDEX "idx_payment_orders_user" ON "payment_orders" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_payment_orders_status" ON "payment_orders" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_payment_orders_created" ON "payment_orders" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_payment_orders_tenant" ON "payment_orders" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_providers_tenant" ON "providers" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_refresh_tokens_user" ON "refresh_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_refresh_tokens_hash" ON "refresh_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "idx_rework_refusals_user" ON "rework_refusals" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_rework_refusals_created" ON "rework_refusals" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_rework_refusals_tenant" ON "rework_refusals" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_settings_tenant" ON "settings" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_tenant_users_user" ON "tenant_users" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_transactions_user" ON "transactions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_transactions_tenant" ON "transactions" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_usage_counters_tenant_period" ON "usage_counters" USING btree ("tenant_id","period");--> statement-breakpoint
CREATE INDEX "idx_users_tenant" ON "users" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_variant_suggestions_variant" ON "variant_suggestions" USING btree ("variant_id");--> statement-breakpoint
CREATE INDEX "idx_variant_suggestions_tenant" ON "variant_suggestions" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_webhook_deliveries_tenant" ON "webhook_deliveries" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_webhook_deliveries_status" ON "webhook_deliveries" USING btree ("status");