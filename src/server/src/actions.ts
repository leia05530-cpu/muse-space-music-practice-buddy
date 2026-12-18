import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, desc, eq } from "drizzle-orm";
import * as schema from "./schema";

const profileOut = z.object({
  displayName: z.string(), instrument: z.string(), level: z.string(), goal: z.string(),
  dailyMinutes: z.number(), bpm: z.number(), beatsPerBar: z.number(), onboarded: z.boolean(),
});
const pieceOut = z.object({
  id: z.number(), title: z.string(), source: z.string(),
  status: z.enum(["想练", "练习中", "熟练", "暂停"]),
  focus: z.string(), nextStep: z.string(), isExample: z.boolean(),
});
const sessionOut = z.object({
  id: z.number(), pieceId: z.number().nullable(), pieceTitle: z.string(), date: z.string(),
  minutes: z.number(), focus: z.string(), feeling: z.enum(["顺畅", "有点卡", "很卡"]),
  note: z.string(), nextStep: z.string(), isExample: z.boolean(),
});
const ok = z.object({ ok: z.literal(true) });

async function ensureProfile(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.profile).where(eq(schema.profile.id, 1));
  if (!rows[0]) {
    await db.insert(schema.profile).values({ id: 1 });
    const again = await db.select().from(schema.profile).where(eq(schema.profile.id, 1));
    return again[0]!;
  }
  return rows[0];
}

function dateStr(offsetDays: number) {
  const d = new Date(); d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const Actions = {
  getState: defineAction({
    description: "读取练习资料、曲目与练习记录。",
    request: z.object({}),
    response: z.object({ profile: profileOut, pieces: z.array(pieceOut), sessions: z.array(sessionOut) }),
    async handler(ctx) {
      const p = await ensureProfile(ctx);
      const db = ctx.db<typeof schema>();
      const pieces = await db.select().from(schema.pieces).orderBy(asc(schema.pieces.id));
      const sessions = await db.select().from(schema.sessions).orderBy(desc(schema.sessions.date), desc(schema.sessions.id)).limit(400);
      return {
        profile: { displayName: p.displayName, instrument: p.instrument, level: p.level, goal: p.goal, dailyMinutes: p.dailyMinutes, bpm: p.bpm, beatsPerBar: p.beatsPerBar, onboarded: p.onboarded === 1 },
        pieces: pieces.map((x) => ({ id: x.id, title: x.title, source: x.source, status: x.status, focus: x.focus, nextStep: x.nextStep, isExample: x.isExample === 1 })),
        sessions: sessions.map((x) => ({ id: x.id, pieceId: x.pieceId, pieceTitle: x.pieceTitle, date: x.date, minutes: x.minutes, focus: x.focus, feeling: x.feeling, note: x.note, nextStep: x.nextStep, isExample: x.isExample === 1 })),
      };
    },
  }),

  saveProfile: defineAction({
    description: "保存首次自填的练习资料。",
    request: z.object({
      displayName: z.string().trim().max(30), instrument: z.string().trim().max(40),
      level: z.string().trim().max(20), goal: z.string().trim().max(120),
      dailyMinutes: z.number().int().min(5).max(600),
    }),
    response: ok,
    async handler(ctx, args): Promise<z.infer<typeof ok>> {
      await ensureProfile(ctx);
      await ctx.db<typeof schema>().update(schema.profile)
        .set({ ...args, onboarded: 1 }).where(eq(schema.profile.id, 1));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  savePrefs: defineAction({
    description: "保存节拍器速度与拍号偏好。",
    request: z.object({ bpm: z.number().int().min(30).max(240), beatsPerBar: z.number().int().min(2).max(12) }),
    response: ok,
    async handler(ctx, args): Promise<z.infer<typeof ok>> {
      await ensureProfile(ctx);
      await ctx.db<typeof schema>().update(schema.profile).set(args).where(eq(schema.profile.id, 1));
      return { ok: true };
    },
  }),

  addPiece: defineAction({
    description: "新增一首练习曲目。",
    request: z.object({
      title: z.string().trim().min(1, "请填写曲目名").max(80),
      source: z.string().trim().max(80),
      status: z.enum(["想练", "练习中", "熟练", "暂停"]),
      focus: z.string().trim().max(200), nextStep: z.string().trim().max(200),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const [row] = await ctx.db<typeof schema>().insert(schema.pieces).values(args).returning();
      ctx.invalidateQueries(); return { id: row!.id };
    },
  }),

  updatePiece: defineAction({
    description: "更新曲目状态、难点与下一步。",
    request: z.object({
      id: z.number().int(), title: z.string().trim().min(1).max(80), source: z.string().trim().max(80),
      status: z.enum(["想练", "练习中", "熟练", "暂停"]),
      focus: z.string().trim().max(200), nextStep: z.string().trim().max(200),
    }),
    response: ok,
    async handler(ctx, args): Promise<z.infer<typeof ok>> {
      const { id, ...rest } = args;
      await ctx.db<typeof schema>().update(schema.pieces)
        .set({ ...rest, isExample: 0, updatedAt: new Date() }).where(eq(schema.pieces.id, id));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  deletePiece: defineAction({
    description: "删除一首曲目（练习记录保留）。",
    request: z.object({ id: z.number().int() }), response: ok,
    async handler(ctx, args): Promise<z.infer<typeof ok>> {
      await ctx.db<typeof schema>().delete(schema.pieces).where(eq(schema.pieces.id, args.id));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  addSession: defineAction({
    description: "记录一次练习，不打分，只记感受与下一步。",
    request: z.object({
      pieceId: z.number().int().nullable(), pieceTitle: z.string().trim().max(80),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), minutes: z.number().int().min(1).max(1440),
      focus: z.string().trim().max(120), feeling: z.enum(["顺畅", "有点卡", "很卡"]),
      note: z.string().trim().max(500), nextStep: z.string().trim().max(200),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const [row] = await ctx.db<typeof schema>().insert(schema.sessions).values(args).returning();
      ctx.invalidateQueries(); return { id: row!.id };
    },
  }),

  deleteSession: defineAction({
    description: "删除一条练习记录。",
    request: z.object({ id: z.number().int() }), response: ok,
    async handler(ctx, args): Promise<z.infer<typeof ok>> {
      await ctx.db<typeof schema>().delete(schema.sessions).where(eq(schema.sessions.id, args.id));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  loadExample: defineAction({
    description: "载入可清空的示例曲目与练习记录。",
    request: z.object({}), response: ok,
    async handler(ctx): Promise<z.infer<typeof ok>> {
      const db = ctx.db<typeof schema>();
      const existing = await db.select().from(schema.pieces).where(eq(schema.pieces.isExample, 1));
      if (existing.length) return { ok: true };
      const seeds = [
        { title: "示例 · 音阶与长音", source: "基础练习", status: "练习中" as const, focus: "气息稳定、音准贴住参考音", nextStep: "慢速上行音阶，每音停 2 拍" },
        { title: "示例 · 一首想练的歌", source: "自选曲目", status: "想练" as const, focus: "先分清主歌与副歌段落", nextStep: "只练前 8 小节，节拍器 60" },
        { title: "示例 · 节奏型练习", source: "基础练习", status: "练习中" as const, focus: "弱拍进入时容易抢拍", nextStep: "开节拍器数拍，先空拍再进入" },
      ];
      const ids: number[] = [];
      for (const s of seeds) {
        const [r] = await db.insert(schema.pieces).values({ ...s, isExample: 1 }).returning();
        ids.push(r!.id);
      }
      await db.insert(schema.sessions).values([
        { pieceId: ids[0] ?? null, pieceTitle: seeds[0]!.title, date: dateStr(-2), minutes: 15, focus: "长音", feeling: "有点卡" as const, note: "示例记录：高音区气息有点飘。", nextStep: "先降半音练稳再上去", isExample: 1 },
        { pieceId: ids[2] ?? null, pieceTitle: seeds[2]!.title, date: dateStr(-1), minutes: 20, focus: "节奏型", feeling: "顺畅" as const, note: "示例记录：跟节拍器走稳了。", nextStep: "速度 +4 再练一轮", isExample: 1 },
        { pieceId: ids[0] ?? null, pieceTitle: seeds[0]!.title, date: dateStr(0), minutes: 10, focus: "音阶", feeling: "有点卡" as const, note: "示例记录：下行容易偏低。", nextStep: "下行逐音对照参考音", isExample: 1 },
      ]);
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  clearExample: defineAction({
    description: "清空全部示例曲目与示例记录。",
    request: z.object({}), response: ok,
    async handler(ctx): Promise<z.infer<typeof ok>> {
      const db = ctx.db<typeof schema>();
      await db.batch([
        db.delete(schema.sessions).where(eq(schema.sessions.isExample, 1)),
        db.delete(schema.pieces).where(eq(schema.pieces.isExample, 1)),
      ]);
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  clearAll: defineAction({
    description: "清空全部曲目、记录并重置资料。",
    request: z.object({}), response: ok,
    async handler(ctx): Promise<z.infer<typeof ok>> {
      const db = ctx.db<typeof schema>();
      await db.batch([db.delete(schema.sessions), db.delete(schema.pieces)]);
      await ensureProfile(ctx);
      await db.update(schema.profile).set({ displayName: "", instrument: "", level: "刚开始", goal: "", dailyMinutes: 20, onboarded: 0 }).where(eq(schema.profile.id, 1));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),
} satisfies ActionsModule;
