import {
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ClubController } from './club.controller';
import { generate } from './ai';
import { PrismaService } from '../../database/prisma/prisma.service';

describe('Study club', () => {
  const req = { user: { id: 'student' } };
  const draft = { topicId: 'math', difficulty: 'BEGINNER' as const, count: 1 };
  it('keeps the review queue and AI spending restricted to staff', async () => {
    const db = {
      user: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ role: 'STUDENT' }),
      },
    };
    const club = new ClubController(db as unknown as PrismaService);
    await expect(club.feed(req, 'review')).rejects.toThrow(ForbiddenException);
    await expect(club.draft(req, draft)).rejects.toThrow(ForbiddenException);
    await expect(
      club.review(req, 'post', { status: 'APPROVED' }),
    ).rejects.toThrow(ForbiddenException);
  });
  it('keeps answer keys out of student feeds', async () => {
    const db = {
      user: { findUniqueOrThrow: async () => ({ role: 'STUDENT' }) },
      follow: { findMany: async () => [] },
      studyEntry: {
        findMany: async () => [
          { id: 'post', authorId: 'author', cards: [{ correct: 1 }] },
        ],
      },
      studyVote: { groupBy: async () => [] },
    };
    const club = new ClubController(db as unknown as PrismaService);
    const { entries } = await club.feed(req);
    expect(entries[0].count).toBe(1);
    expect(entries[0]).not.toHaveProperty('cards');
  });
  it('handles missing AI configuration and requests a structured draft without student data', async () => {
    const before = process.env.OPENAI_API_KEY;
    const spy = jest.spyOn(global, 'fetch');
    try {
      delete process.env.OPENAI_API_KEY;
      await expect(generate('Math', draft)).rejects.toThrow(
        ServiceUnavailableException,
      );
      expect(spy).not.toHaveBeenCalled();
      process.env.OPENAI_API_KEY = 'test-key';
      const cards = [
        {
          prompt: 'What is five plus one?',
          options: ['5', '6', '7', '8'],
          correct: 1,
          explanation: 'Count one more.',
        },
      ];
      spy.mockResolvedValueOnce(
        Response.json({
          choices: [{ message: { content: JSON.stringify({ cards }) } }],
        }),
      );
      await expect(generate('Math', draft)).resolves.toEqual({ cards });
      expect(String(spy.mock.calls[0][1]?.body)).toContain('BEGINNER');
    } finally {
      spy.mockRestore();
      if (before === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = before;
    }
  });
});
