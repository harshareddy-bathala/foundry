CREATE TYPE "public"."post_status" AS ENUM('draft', 'published', 'submitted', 'graded');--> statement-breakpoint
CREATE TYPE "public"."project_type" AS ENUM('weekend', 'mini', 'final_year');--> statement-breakpoint
CREATE TYPE "public"."team_status" AS ENUM('pending', 'accepted', 'declined');--> statement-breakpoint
CREATE TABLE "posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"author_id" uuid NOT NULL,
	"title" text NOT NULL,
	"slug" text NOT NULL,
	"description" text NOT NULL,
	"project_type" "project_type" NOT NULL,
	"status" "post_status" DEFAULT 'draft' NOT NULL,
	"department" text NOT NULL,
	"semester_built" integer NOT NULL,
	"domain" "domain_tag",
	"tech_stack" text[] DEFAULT '{}'::text[] NOT NULL,
	"github_url" text,
	"demo_url" text,
	"demo_video_url" text,
	"cover_image_url" text,
	"frozen_demo_url" text,
	"published_at" timestamp with time zone,
	"parent_post_id" uuid,
	"fork_rationale" text,
	"fork_count" integer DEFAULT 0 NOT NULL,
	"upvote_count" integer DEFAULT 0 NOT NULL,
	"comment_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "posts_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "team_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"post_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"status" "team_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"responded_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_parent_post_id_posts_id_fk" FOREIGN KEY ("parent_post_id") REFERENCES "public"."posts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "posts_status_published_idx" ON "posts" USING btree ("status","published_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "posts_author_idx" ON "posts" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "posts_department_idx" ON "posts" USING btree ("department");--> statement-breakpoint
CREATE INDEX "posts_parent_idx" ON "posts" USING btree ("parent_post_id");--> statement-breakpoint
CREATE INDEX "posts_tech_stack_idx" ON "posts" USING gin ("tech_stack");--> statement-breakpoint
CREATE UNIQUE INDEX "team_members_post_user_idx" ON "team_members" USING btree ("post_id","user_id");--> statement-breakpoint
CREATE INDEX "team_members_user_status_idx" ON "team_members" USING btree ("user_id","status");