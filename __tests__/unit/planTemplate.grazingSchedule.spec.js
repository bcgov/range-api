import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

const projectRoot = process.cwd();

// Minimal ZIP reader (stored/deflated entries only) so the test needs no extra dependency.
const readZipEntry = (zipPath, entryName) => {
  const buf = fs.readFileSync(zipPath);
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const entryCount = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < entryCount; i++) {
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const nameLength = buf.readUInt16LE(offset + 28);
    const extraLength = buf.readUInt16LE(offset + 30);
    const commentLength = buf.readUInt16LE(offset + 32);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);
    const name = buf.toString('utf8', offset + 46, offset + 46 + nameLength);
    if (name === entryName) {
      const localNameLength = buf.readUInt16LE(localHeaderOffset + 26);
      const localExtraLength = buf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
      const data = buf.subarray(dataStart, dataStart + compressedSize);
      return (method === 0 ? data : zlib.inflateRawSync(data)).toString('utf8');
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error(`${entryName} not found in ${zipPath}`);
};

describe('planTemplate_GrazingSchedule.docx', () => {
  const documentXml = readZipEntry(path.join(projectRoot, 'planTemplate_GrazingSchedule.docx'), 'word/document.xml');
  const documentText = documentXml.replace(/<[^>]+>/g, '');
  const count = (needle) => documentXml.split(needle).length - 1;

  // Floating tables inside the schedule loop make LibreOffice's DOCX->PDF
  // conversion in CDOGS take far longer than the request timeout once
  // schedules span page breaks (#590).
  it('has no floating (text-wrapped) tables', () => {
    expect(count('<w:tblpPr')).toBe(0);
  });

  // Back-to-back tables are merged by the renderer, which drops the borders of
  // the schedule entries table.
  it('has no adjacent tables without a separating paragraph', () => {
    expect(count('</w:tbl><w:tbl>')).toBe(0);
  });

  it('still renders the AUM summary below each schedule', () => {
    expect(documentText).toContain('{$s[i].authorizedAUM}');
    expect(documentText).toContain('{$s[i].crownTotalAUM}');
    expect(documentText).toContain('{$s[i].percentUse}');
  });
});

// Label must match the web UI wording (#592).
describe.each(['planTemplate_GrazingSchedule.docx', 'planTemplate_HaycuttingSchedule.docx'])('%s', (template) => {
  it('labels the schedule narrative "Schedule/Amendment Description"', () => {
    const documentText = readZipEntry(path.join(projectRoot, template), 'word/document.xml').replace(/<[^>]+>/g, '');
    expect(documentText).toContain('Schedule/Amendment Description');
    expect(documentText).not.toContain('Schedule Description');
  });
});
