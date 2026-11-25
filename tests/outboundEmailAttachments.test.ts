import {
  MAX_OUTBOUND_ATTACHMENTS,
  MAX_OUTBOUND_ATTACHMENTS_TOTAL_BYTES,
  MAX_OUTBOUND_ATTACHMENT_FILE_BYTES,
  buildAsciiStorageObjectKey,
  formatAttachmentSize,
  inferOutboundMimeType,
  sanitizeOutboundFilename,
  stripInlineBase64FromMetadata,
  validateOutboundAttachmentCandidate,
} from '../src/utils/outboundEmailAttachments.js';
import {
  decodeValidatedBase64,
  isOwnedStoragePath,
  resolveOutboundEmailAttachments,
} from '../server/outboundEmailAttachments.js';

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function runTests() {
  console.log('=== Running Outbound Email Attachments Tests ===\n');

  // Test 1: filename sanitization & ASCII storage key
  {
    assert(sanitizeOutboundFilename('../../etc/passwd') === 'passwd', 'Strip path traversal');
    assert(sanitizeOutboundFilename('御見積書_株式会社テスト (2026).pdf') === '御見積書_株式会社テスト (2026).pdf', 'Preserve Japanese display filename');
    assert(sanitizeOutboundFilename('bad\r\nname<>.pdf') === 'bad_name_.pdf', 'Strip unsafe filename characters');

    const key = buildAsciiStorageObjectKey('user-123', 'att-456', '御見積書_2026.pdf');
    assert(key.startsWith('user-123/outbound/att-456-'), `Storage key prefix: ${key}`);
    assert(key.endsWith('.pdf'), `Storage key keeps extension: ${key}`);
    assert(/^[a-zA-Z0-9._/-]+$/.test(key), `Storage key is ASCII-safe: ${key}`);
    console.log('  ✓ sanitizeOutboundFilename & buildAsciiStorageObjectKey passed');
  }

  // Test 2: validateOutboundAttachmentCandidate & formatAttachmentSize
  {
    assert(formatAttachmentSize(512) === '512 B', 'Format bytes');
    assert(formatAttachmentSize(2048) === '2.0 KB', 'Format KB');
    assert(formatAttachmentSize(3 * 1024 * 1024) === '3.0 MB', 'Format MB');

    const okPdf = validateOutboundAttachmentCandidate({ name: 'proposal.pdf', size: 1024 * 500 }, []);
    assert(okPdf.ok === true, 'Allow valid PDF');

    const blockedExe = validateOutboundAttachmentCandidate({ name: 'installer.exe', size: 1024 }, []);
    assert(blockedExe.ok === false, 'Block .exe extension');

    const blockedJs = validateOutboundAttachmentCandidate({ name: 'script.js', size: 1024 }, []);
    assert(blockedJs.ok === false, 'Block .js extension');

    const emptyFile = validateOutboundAttachmentCandidate({ name: 'empty.pdf', size: 0 }, []);
    assert(emptyFile.ok === false, 'Reject 0-byte file');

    const tooBigFile = validateOutboundAttachmentCandidate(
      { name: 'huge.zip', size: MAX_OUTBOUND_ATTACHMENT_FILE_BYTES + 1 },
      [],
    );
    assert(tooBigFile.ok === false, 'Reject >15MB file');

    const tooBigTotal = validateOutboundAttachmentCandidate(
      { name: 'extra.pdf', size: 6 * 1024 * 1024 },
      [{ size: MAX_OUTBOUND_ATTACHMENTS_TOTAL_BYTES - 5 * 1024 * 1024 }],
    );
    assert(tooBigTotal.ok === false, 'Reject exceeding 20MB total');

    const tooMany = validateOutboundAttachmentCandidate(
      { name: 'eleventh.pdf', size: 100 },
      Array.from({ length: MAX_OUTBOUND_ATTACHMENTS }, () => ({ size: 100 })),
    );
    assert(tooMany.ok === false, 'Reject >10 attachments');

    assert(inferOutboundMimeType('application/octet-stream', 'sheet.xlsx').includes('spreadsheetml'), 'Infer xlsx MIME');
    console.log('  ✓ validateOutboundAttachmentCandidate & MIME inference passed');
  }

  // Test 3: isOwnedStoragePath & decodeValidatedBase64 & stripInlineBase64FromMetadata
  {
    assert(isOwnedStoragePath('user-abc/outbound/file.pdf', 'user-abc') === true, 'Owned path allowed');
    assert(isOwnedStoragePath('user-xyz/outbound/file.pdf', 'user-abc') === false, 'Other user path rejected');
    assert(isOwnedStoragePath('user-abc/../user-xyz/file.pdf', 'user-abc') === false, 'Traversal rejected');
    assert(isOwnedStoragePath('/user-abc/outbound/file.pdf', 'user-abc') === false, 'Leading slash rejected');

    const b64 = Buffer.from('hello-pdf').toString('base64');
    const decoded = decodeValidatedBase64(`data:application/pdf;base64,${b64}`);
    assert(decoded !== null && decoded.toString('utf8') === 'hello-pdf', 'Decode data URI base64');
    assert(decodeValidatedBase64('') === null, 'Reject empty base64');

    const stripped = stripInlineBase64FromMetadata([
      {
        id: '1',
        filename: 'a.pdf',
        content_type: 'application/pdf',
        size: 123,
        storage_path: 'u1/outbound/1-a.pdf',
        bucket: 'mst-email-attachments',
        content_base64: b64,
      },
    ]);
    assert(!('content_base64' in stripped[0]), 'Strip content_base64 before DB persistence');
    console.log('  ✓ isOwnedStoragePath, decodeValidatedBase64 & stripInlineBase64FromMetadata passed');
  }

  // Test 4: resolveOutboundEmailAttachments (Storage + customer_document + base64 + ownership check)
  {
    const ownerId = '11111111-1111-4111-8111-111111111111';
    const docId = '22222222-2222-4222-8222-222222222222';
    const excludedDocId = '33333333-3333-4333-8333-333333333333';

    const mockSupabase: any = {
      storage: {
        from: (_bucket: string) => ({
          download: async (path: string) => {
            if (path === `${ownerId}/outbound/att1-quote.xlsx`) {
              return {
                data: {
                  type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                  arrayBuffer: async () => new TextEncoder().encode('xlsx-bytes').buffer,
                },
                error: null,
              };
            }
            return { data: null, error: new Error('Not found') };
          },
        }),
      },
      from: (table: string) => {
        if (table === 'customer_documents') {
          return {
            select: () => ({
              eq: (_col: string, val: string) => ({
                eq: (_col2: string, val2: string) => ({
                  maybeSingle: async () => {
                    if (val === docId && val2 === ownerId) {
                      return {
                        data: {
                          id: docId,
                          owner_id: ownerId,
                          title: 'テスト御見積書',
                          document_type: 'estimate',
                          body_html: '<p>見積</p>',
                          company_id: null,
                          created_at: '2026-11-25T00:00:00Z',
                        },
                        error: null,
                      };
                    }
                    return { data: null, error: null };
                  },
                }),
              }),
            }),
          };
        }
        return {};
      },
    };

    const resolved = await resolveOutboundEmailAttachments({
      ownerId,
      supabase: mockSupabase,
      generateDocumentPdf: async () => Buffer.from('%PDF-1.4-mock'),
      alreadyIncludedDocId: excludedDocId,
      attachments: [
        {
          id: 'att1',
          filename: 'お見積内訳.xlsx',
          content_type: 'application/octet-stream',
          size: 10,
          storage_path: `${ownerId}/outbound/att1-quote.xlsx`,
          bucket: 'mst-email-attachments',
        },
        {
          id: 'doc-att',
          filename: 'テスト御見積書.pdf',
          content_type: 'application/pdf',
          size: 0,
          document_id: docId,
        },
        {
          id: 'dup-doc',
          filename: '重複書類.pdf',
          content_type: 'application/pdf',
          size: 0,
          document_id: excludedDocId,
        },
        {
          id: 'b64-att',
          filename: 'memo.txt',
          content_type: 'text/plain',
          size: 5,
          content_base64: Buffer.from('hello').toString('base64'),
        },
      ],
    });

    assert(resolved.length === 3, `Expected 3 resolved attachments (excluding duplicate doc), got ${resolved.length}`);
    assert(resolved[0].filename === 'お見積内訳.xlsx', 'Resolved storage attachment filename');
    assert(Buffer.from(resolved[0].content, 'base64').toString('utf8') === 'xlsx-bytes', 'Resolved storage bytes');
    assert(resolved[1].filename === 'テスト御見積書.pdf', 'Resolved customer document PDF filename');
    assert(resolved[1].content_type === 'application/pdf', 'Resolved customer document PDF mime');
    assert(resolved[2].filename === 'memo.txt', 'Resolved inline base64 fallback');

    // Cross-tenant path must throw
    let threwUnauthorized = false;
    try {
      await resolveOutboundEmailAttachments({
        ownerId,
        supabase: mockSupabase,
        generateDocumentPdf: async () => Buffer.from('%PDF'),
        attachments: [
          {
            id: 'evil',
            filename: 'secret.pdf',
            content_type: 'application/pdf',
            size: 100,
            storage_path: 'other-user/outbound/secret.pdf',
          },
        ],
      });
    } catch {
      threwUnauthorized = true;
    }
    assert(threwUnauthorized, 'Must reject storage_path owned by another user');
    console.log('  ✓ resolveOutboundEmailAttachments passed');
  }

  console.log('\n=== All Outbound Email Attachments Tests Passed! ===');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
