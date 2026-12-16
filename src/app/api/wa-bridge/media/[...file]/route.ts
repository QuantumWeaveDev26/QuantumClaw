import fs from 'fs';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');
const MEDIA_DIR = path.join(DATA_DIR, 'media');

const MIME_MAP: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.zip': 'application/zip',
};

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ file: string[] }> }
) {
  const { file } = await context.params;
  if (!Array.isArray(file) || file.length === 0) {
    return NextResponse.json({ ok: false, error: 'Missing file path' }, { status: 400 });
  }

  // Prevent path traversal
  const safeSegments = file.map((seg) => path.basename(seg)).filter(Boolean);
  const fullPath = path.resolve(MEDIA_DIR, ...safeSegments);
  if (!fullPath.startsWith(path.resolve(MEDIA_DIR))) {
    return NextResponse.json({ ok: false, error: 'Invalid path' }, { status: 403 });
  }

  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return NextResponse.json({ ok: false, error: 'Media not found' }, { status: 404 });
  }

  const ext = path.extname(fullPath).toLowerCase();
  const contentType = MIME_MAP[ext] || 'application/octet-stream';
  const buffer = fs.readFileSync(fullPath);

  return new NextResponse(buffer, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=86400',
      'Content-Length': String(buffer.length),
    },
  });
}
