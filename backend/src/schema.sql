CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS documents (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL,
  status          text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'ready', 'failed')),
  error           text,
  page_count      int,
  pages_done      int NOT NULL DEFAULT 0,
  -- Vectors from different models cannot be compared, so search only looks at matching documents.
  embedding_model text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- Added later: recognises a file that is already in the library.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS content_hash text;

CREATE TABLE IF NOT EXISTS chunks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('text', 'table', 'figure')),
  page        int NOT NULL,
  position    int NOT NULL,
  section     text NOT NULL DEFAULT '',
  caption     text NOT NULL DEFAULT '',
  content     text NOT NULL DEFAULT '',
  bbox        real[],
  image_file  text,
  embedding   vector(1536) NOT NULL
);
CREATE INDEX IF NOT EXISTS chunks_document ON chunks (document_id);

CREATE TABLE IF NOT EXISTS conversations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS messages (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  question        text NOT NULL,
  answer          text NOT NULL,
  -- answered, not_found (the material does not say) or uncited (no usable citation came back)
  outcome         text NOT NULL,
  sources         jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
