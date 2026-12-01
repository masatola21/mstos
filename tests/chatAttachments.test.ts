import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import {
  buildAttachmentContextText,
  classifyChatAttachment,
  decodeTextBytesWithJapaneseFallback,
  extractOfficeDocumentText,
  MAX_CHAT_ATTACHMENTS,
  MAX_CHAT_PDF_FILE_BYTES,
  sanitizeServerChatAttachments,
  stripChatAttachmentPayloadsForRequest,
  stripChatAttachmentPayloadsForStorage,
} from '../src/utils/chatAttachments.js';

describe('AI President Chat Attachments Tests', () => {
  it('classifies supported image, PDF, text, and Office files while blocking dangerous executables', () => {
    assert.deepEqual(classifyChatAttachment('chart.png', 'image/png'), {
      kind: 'image',
      mimeType: 'image/png',
      extension: 'png',
      isOfficeDoc: false,
    });
    assert.deepEqual(classifyChatAttachment('proposal.pdf', ''), {
      kind: 'pdf',
      mimeType: 'application/pdf',
      extension: 'pdf',
      isOfficeDoc: false,
    });
    assert.deepEqual(classifyChatAttachment('sales.csv', 'application/octet-stream'), {
      kind: 'text',
      mimeType: 'text/csv',
      extension: 'csv',
      isOfficeDoc: false,
    });
    assert.deepEqual(classifyChatAttachment('report.docx', ''), {
      kind: 'text',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      extension: 'docx',
      isOfficeDoc: true,
    });
    assert.equal(classifyChatAttachment('malware.exe', 'application/octet-stream'), null);
    assert.equal(classifyChatAttachment('script.js', 'text/javascript'), null);
    assert.equal(classifyChatAttachment('archive.zip', 'application/zip'), null);
  });

  it('decodes UTF-8 and Japanese Shift_JIS CSV/text buffers cleanly', () => {
    const utf8Text = '売上,粗利\n1200000,850000';
    assert.equal(decodeTextBytesWithJapaneseFallback(strToU8(utf8Text)), utf8Text);

    // Shift_JIS bytes for "売上" = 0x94 0x84 0x8F 0xE3
    const sjisBytes = new Uint8Array([0x94, 0x84, 0x8f, 0xe3, 0x2c, 0x31, 0x30, 0x30]);
    const decoded = decodeTextBytesWithJapaneseFallback(sjisBytes);
    assert.equal(decoded, '売上,100');
  });

  it('extracts text cleanly from .docx, .xlsx, and .pptx archives', () => {
    const docxBytes = zipSync({
      'word/document.xml': strToU8(
        '<w:document><w:body><w:p><w:r><w:t>月次経営会議アジェンダ</w:t></w:r></w:p><w:p><w:r><w:t>粗利率 &amp; LTV 改善</w:t></w:r></w:p></w:body></w:document>',
      ),
    });
    const docxText = extractOfficeDocumentText(docxBytes, 'docx');
    assert.match(docxText, /月次経営会議アジェンダ/);
    assert.match(docxText, /粗利率 & LTV 改善/);

    const xlsxBytes = zipSync({
      'xl/sharedStrings.xml': strToU8('<sst><si><t>商品名</t></si><si><t>単価</t></si></sst>'),
      'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="売上集計" sheetId="1"/></sheets></workbook>'),
      'xl/worksheets/sheet1.xml': strToU8(
        '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>顧問プラン</t></is></c><c r="B2"><v>300000</v></c></row></sheetData></worksheet>',
      ),
    });
    const xlsxText = extractOfficeDocumentText(xlsxBytes, 'xlsx');
    assert.match(xlsxText, /\[売上集計\]/);
    assert.match(xlsxText, /商品名\t単価/);
    assert.match(xlsxText, /顧問プラン\t300000/);

    const pptxBytes = zipSync({
      'ppt/slides/slide1.xml': strToU8(
        '<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>来期戦略方針</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>',
      ),
    });
    const pptxText = extractOfficeDocumentText(pptxBytes, 'pptx');
    assert.match(pptxText, /\[スライド1\]/);
    assert.match(pptxText, /来期戦略方針/);
  });

  it('validates server attachment payloads strictly and rejects invalid/oversized/excess inputs', () => {
    const validPngBase64 = Buffer.from('fake-png-bytes').toString('base64');
    const valid = sanitizeServerChatAttachments([
      {
        fileName: 'screen.png',
        mimeType: 'image/png',
        kind: 'image',
        dataBase64: validPngBase64,
      },
      {
        fileName: 'notes.csv',
        mimeType: 'text/csv',
        kind: 'text',
        size: 18,
        extractedText: '顧客A,商談中',
      },
    ]);
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.attachments.length, 2);
      assert.equal(valid.attachments[0].fileName, 'screen.png');
      assert.equal(valid.attachments[1].extractedText, '顧客A,商談中');
    }

    const blocked = sanitizeServerChatAttachments([
      { fileName: 'run.exe', mimeType: 'application/octet-stream', dataBase64: validPngBase64 },
    ]);
    assert.equal(blocked.ok, false);

    const badBase64 = sanitizeServerChatAttachments([
      { fileName: 'screen.png', mimeType: 'image/png', dataBase64: 'not*valid*base64!' },
    ]);
    assert.equal(badBase64.ok, false);

    const tooMany = sanitizeServerChatAttachments(
      Array.from({ length: MAX_CHAT_ATTACHMENTS + 1 }, (_, i) => ({
        fileName: `doc${i}.txt`,
        mimeType: 'text/plain',
        extractedText: 'hello',
      })),
    );
    assert.equal(tooMany.ok, false);

    const oversizedPdf = sanitizeServerChatAttachments([
      {
        fileName: 'huge.pdf',
        mimeType: 'application/pdf',
        dataBase64: Buffer.alloc(MAX_CHAT_PDF_FILE_BYTES + 128, 1).toString('base64'),
      },
    ]);
    assert.equal(oversizedPdf.ok, false);
  });

  it('strips heavy payloads before localStorage persistence and request forwarding', () => {
    const payload = [
      {
        id: 'att-1',
        fileName: 'deck.pdf',
        mimeType: 'application/pdf',
        size: 1024,
        kind: 'pdf' as const,
        dataBase64: 'AAAA',
        previewDataUrl: 'data:image/png;base64,AAAA',
      },
      {
        id: 'att-2',
        fileName: 'memo.txt',
        mimeType: 'text/plain',
        size: 20,
        kind: 'text' as const,
        extractedText: '本文テスト',
      },
    ];

    const stored = stripChatAttachmentPayloadsForStorage(payload);
    assert.equal(stored?.length, 2);
    assert.equal(Object.hasOwn(stored![0], 'dataBase64'), false);
    assert.equal(Object.hasOwn(stored![0], 'previewDataUrl'), false);
    assert.equal(Object.hasOwn(stored![1], 'extractedText'), false);

    const reqPayload = stripChatAttachmentPayloadsForRequest(payload);
    assert.equal(Object.hasOwn(reqPayload![0], 'previewDataUrl'), false);
    assert.equal(reqPayload![0].dataBase64, 'AAAA');
    assert.equal(reqPayload![1].extractedText, '本文テスト');

    const promptText = buildAttachmentContextText(reqPayload);
    assert.match(promptText, /deck\.pdf（PDF資料）/);
    assert.match(promptText, /memo\.txt/);
    assert.match(promptText, /本文テスト/);
  });
});
