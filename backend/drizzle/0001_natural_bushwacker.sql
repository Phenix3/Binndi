ALTER TABLE "document_types" ALTER COLUMN "name" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "document_types" ADD COLUMN "name_col" text DEFAULT '' NOT NULL;