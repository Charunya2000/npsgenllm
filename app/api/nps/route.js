import { NextResponse } from 'next/server';
import { bcsChatBotGraphStream } from '@services/langgraphs/bcsChatBot/bcsChatbotService2';
import { setServerSession } from '@/utils/getSession.js';

export async function POST(request) {
  try {
    const body = await request.json();
    const { nuid, text } = body;
    setServerSession({
      nuid,
      firstName: '',
      lastName: '',
      email: '',
      groups: [],
      createdAt: new Date(),
    });
    // Pass both nuid and text to the chatbot service
    const result = await bcsChatBotGraphStream({ userMessage: text, metadata: { nuid }, teamName: 'bcschatbot' });
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    console.error('Error in NPS POST handler:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
