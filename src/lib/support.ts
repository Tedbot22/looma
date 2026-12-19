export interface SupportMessage {
  id: string
  role: 'user' | 'assistant' | 'agent' // agent = a customer-service person typing live
  content: string
  created_at: string
  sender_name?: string | null // the agent's first name, for role "agent"
}

export interface SupportConversation {
  id: string
  status: 'ai' | 'escalated' | 'resolved'
  summary: string | null
  escalated_at: string | null
  agent_name?: string | null // set once an agent has the chat
}

export interface SupportSnapshot {
  conversation: SupportConversation
  messages: SupportMessage[]
}

// What "resume" returns: the open conversation, or none (nothing is ever started by looking).
export interface ResumeSnapshot {
  conversation: SupportConversation | null
  messages: SupportMessage[]
}

export const MAX_SUPPORT_MESSAGE = 1000

// "08012345678" -> "2348012345678" for wa.me links (the owner replying to a customer).
export function whatsappDigits(phone: string): string {
  const d = phone.replace(/\D/g, '')
  return d.startsWith('0') ? `234${d.slice(1)}` : d
}
