import { createContext } from 'react';
import type { ChatRoom } from '@/entities/chat/model/chat.types';

export type UnreadRoom = Pick<ChatRoom, 'id' | 'displayTitle' | 'unreadCount' | 'lastMessageAt'>;
export const UnreadRooms = createContext<UnreadRoom[] | null>(null);
