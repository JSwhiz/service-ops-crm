ALTER TABLE "chat_room_participants"
  ADD COLUMN "pinnedAt" TIMESTAMP(3),
  ADD COLUMN "muted" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "historyClearedAt" TIMESTAMP(3),
  ADD COLUMN "removedAt" TIMESTAMP(3);

ALTER TABLE "users" ADD COLUMN "avatarUpdatedAt" TIMESTAMP(3);
ALTER TABLE "chat_rooms" ADD COLUMN "avatarUpdatedAt" TIMESTAMP(3);

CREATE TABLE "user_avatar_images" (
  "userId" TEXT PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "mimeType" TEXT NOT NULL,
  "content" BYTEA NOT NULL
);

CREATE TABLE "chat_room_avatar_images" (
  "roomId" TEXT PRIMARY KEY REFERENCES "chat_rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "mimeType" TEXT NOT NULL,
  "content" BYTEA NOT NULL
);
