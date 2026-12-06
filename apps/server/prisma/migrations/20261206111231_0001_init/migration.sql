-- CreateTable
CREATE TABLE "recordings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "original_filename" TEXT NOT NULL,
    "file_path" TEXT NOT NULL,
    "file_size_bytes" INTEGER NOT NULL,
    "mime_type" TEXT NOT NULL,
    "duration_ms" INTEGER NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'zh-CN',
    "status" TEXT NOT NULL,
    "failed_stage" TEXT,
    "error_code" TEXT,
    "error_message" TEXT,
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "transcripts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "recording_id" TEXT NOT NULL,
    "full_text" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "asr_provider" TEXT NOT NULL,
    "asr_model" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "transcripts_recording_id_fkey" FOREIGN KEY ("recording_id") REFERENCES "recordings" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "transcript_segments" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "transcript_id" TEXT NOT NULL,
    "seq_no" INTEGER NOT NULL,
    "start_ms" INTEGER NOT NULL,
    "end_ms" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "confidence" REAL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "transcript_segments_transcript_id_fkey" FOREIGN KEY ("transcript_id") REFERENCES "transcripts" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "knowledge_points" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "recording_id" TEXT NOT NULL,
    "source_segment_id" TEXT,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "knowledge_points_recording_id_fkey" FOREIGN KEY ("recording_id") REFERENCES "recordings" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "knowledge_points_source_segment_id_fkey" FOREIGN KEY ("source_segment_id") REFERENCES "transcript_segments" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "todos" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "recording_id" TEXT NOT NULL,
    "source_knowledge_point_id" TEXT,
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "due_at" DATETIME,
    "status" TEXT NOT NULL,
    "completed_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "todos_recording_id_fkey" FOREIGN KEY ("recording_id") REFERENCES "recordings" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "todos_source_knowledge_point_id_fkey" FOREIGN KEY ("source_knowledge_point_id") REFERENCES "knowledge_points" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "flashcards" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "recording_id" TEXT NOT NULL,
    "source_knowledge_point_id" TEXT,
    "front" TEXT NOT NULL,
    "back" TEXT NOT NULL,
    "review_state" TEXT NOT NULL,
    "review_count" INTEGER NOT NULL DEFAULT 0,
    "last_reviewed_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "flashcards_recording_id_fkey" FOREIGN KEY ("recording_id") REFERENCES "recordings" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "flashcards_source_knowledge_point_id_fkey" FOREIGN KEY ("source_knowledge_point_id") REFERENCES "knowledge_points" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "recordings_status_created_at_idx" ON "recordings"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "recordings_created_at_idx" ON "recordings"("created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "transcripts_recording_id_key" ON "transcripts"("recording_id");

-- CreateIndex
CREATE INDEX "transcript_segments_transcript_id_start_ms_idx" ON "transcript_segments"("transcript_id", "start_ms");

-- CreateIndex
CREATE UNIQUE INDEX "transcript_segments_transcript_id_seq_no_key" ON "transcript_segments"("transcript_id", "seq_no");

-- CreateIndex
CREATE INDEX "knowledge_points_recording_id_sort_order_idx" ON "knowledge_points"("recording_id", "sort_order");

-- CreateIndex
CREATE INDEX "knowledge_points_source_segment_id_idx" ON "knowledge_points"("source_segment_id");

-- CreateIndex
CREATE INDEX "todos_recording_id_status_created_at_idx" ON "todos"("recording_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "todos_due_at_idx" ON "todos"("due_at");

-- CreateIndex
CREATE INDEX "flashcards_recording_id_review_state_idx" ON "flashcards"("recording_id", "review_state");

-- CreateIndex
CREATE INDEX "flashcards_last_reviewed_at_idx" ON "flashcards"("last_reviewed_at");
