import {
  extractCidReferences,
  inferMimeType,
  isImageAttachment,
  mergeResendAttachmentLists,
  normalizeContentId,
  replaceCidImagesInHtml,
  resolveInboundEmailViewData,
} from '../server/inboundEmailAttachments.js';
import {
  buildInboundEmailSrcDoc,
  hasRichEmailHtml,
  sanitizeInboundEmailHtml,
} from '../src/utils/inboundEmailHtml.js';

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function runTests() {
  console.log('=== Running Inbound Email Images & Attachments Tests ===\n');

  // Test 1: normalizeContentId & isImageAttachment & inferMimeType
  {
    assert(normalizeContentId('<ii_abc123@mail.gmail.com>') === 'ii_abc123@mail.gmail.com', 'Strip angle brackets');
    assert(normalizeContentId('cid:img_01') === 'img_01', 'Strip cid: prefix');
    assert(isImageAttachment('image/png', 'photo.bin') === true, 'Detect image MIME');
    assert(isImageAttachment('application/octet-stream', 'screenshot.PNG') === true, 'Detect image by extension');
    assert(isImageAttachment('application/pdf', 'quote.pdf') === false, 'Exclude PDF from images');
    assert(inferMimeType('application/octet-stream', 'photo.jpg') === 'image/jpeg', 'Infer jpeg MIME');
    console.log('  ✓ normalizeContentId, isImageAttachment & inferMimeType passed');
  }

  // Test 2: extractCidReferences & replaceCidImagesInHtml
  {
    const html = `
      <div>
        <p>スクリーンショットを送ります。</p>
        <img src="cid:ii_m123%40gmail.com" alt="img1" />
        <img src='cid:LOGO_IMG' alt="logo" />
        <div style="background-image: url(cid:bg_banner)"></div>
      </div>
    `;
    const cids = extractCidReferences(html);
    assert(cids.length === 3, `Expected 3 CIDs, got ${cids.length}`);

    const replaced = replaceCidImagesInHtml(html, [
      {
        content_id: '<ii_m123@gmail.com>',
        resolvedUrl: 'https://cdn.example.com/signed/screenshot.png',
      },
      {
        content_id: 'logo_img',
        resolvedUrl: 'data:image/png;base64,iVBORw0KGgo=',
      },
      {
        content_id: 'bg_banner',
        resolvedUrl: 'https://cdn.example.com/signed/banner.jpg',
      },
      {
        content_id: 'evil_img',
        resolvedUrl: 'javascript:alert(1)',
      },
    ]);

    assert(replaced.includes('src="https://cdn.example.com/signed/screenshot.png"'), 'Decoded %40 CID replaced');
    assert(replaced.includes('src="data:image/png;base64,iVBORw0KGgo="'), 'Case-insensitive CID replaced with data URI');
    assert(replaced.includes('url("https://cdn.example.com/signed/banner.jpg")'), 'CSS url(cid:) replaced');
    assert(!replaced.includes('javascript:alert'), 'Unsafe resolved URL ignored');
    console.log('  ✓ extractCidReferences & replaceCidImagesInHtml passed');
  }

  // Test 3: mergeResendAttachmentLists
  {
    const merged = mergeResendAttachmentLists(
      [
        {
          id: 'att_1',
          filename: 'invoice.png',
          content_type: 'image/png',
          content_disposition: 'inline',
          content_id: '<ii_1>',
        },
      ],
      [
        {
          id: 'att_1',
          filename: 'invoice.png',
          content_type: 'image/png',
          size: 4096,
          download_url: 'https://resend-downloads.example.com/att_1',
        },
        {
          id: 'att_2',
          filename: 'contract.pdf',
          content_type: 'application/pdf',
          size: 10240,
          download_url: 'https://resend-downloads.example.com/att_2',
        },
      ],
    );
    assert(merged.length === 2, 'Merged 2 attachments');
    assert(merged[0].content_id === 'ii_1', 'Preserved normalized content_id');
    assert(merged[0].download_url === 'https://resend-downloads.example.com/att_1', 'Merged download_url');
    assert(merged[0].is_image === true && merged[0].is_inline === true, 'Image and inline flags set');
    assert(merged[1].is_image === false, 'PDF flagged as non-image');
    console.log('  ✓ mergeResendAttachmentLists passed');
  }

  // Test 4: sanitizeInboundEmailHtml & buildInboundEmailSrcDoc
  {
    const dirty = `
      <div>
        <script>alert('xss')</script>
        <img src="https://example.com/pic.jpg" onerror="alert(1)" />
        <img src="data:image/png;base64,AAAA" />
        <img src="data:text/html;base64,PHNjcmlwdD4=" />
        <a href="javascript:alert(2)" onclick="hack()">bad</a>
        <a href="https://corp.mstcorp.info">MST</a>
      </div>
    `;
    const clean = sanitizeInboundEmailHtml(dirty);
    assert(!clean.includes('<script'), 'Removed <script>');
    assert(!clean.includes('onerror='), 'Removed onerror handler');
    assert(!clean.includes('onclick='), 'Removed onclick handler');
    assert(!clean.includes('javascript:alert'), 'Neutralized javascript: href');
    assert(!clean.includes('data:text/html'), 'Neutralized data:text/html src');
    assert(clean.includes('src="https://example.com/pic.jpg"'), 'Preserved https image');
    assert(clean.includes('src="data:image/png;base64,AAAA"'), 'Preserved data:image/png');
    assert(clean.includes('target="_blank" rel="noopener noreferrer"'), 'Added safe link target/rel');

    const srcDoc = buildInboundEmailSrcDoc(dirty);
    assert(srcDoc.includes('<!DOCTYPE html>'), 'Wrapped fragment in DOCTYPE');
    assert(srcDoc.includes('max-width: 100%'), 'Included responsive image CSS');
    assert(hasRichEmailHtml('<p>Hello <img src="x.png"/></p>') === true, 'Detected rich HTML');
    assert(hasRichEmailHtml('plain text only') === false, 'Plain text not rich HTML');
    console.log('  ✓ sanitizeInboundEmailHtml & buildInboundEmailSrcDoc passed');
  }

  // Test 5: resolveInboundEmailViewData with Storage signed URL AND retroactive Resend fetch
  {
    const mockSupabaseStorageUrl = {
      storage: {
        from: () => ({
          createSignedUrl: async (path: string) => ({
            data: { signedUrl: `https://storage.example.com/signed/${path}` },
          }),
        }),
      },
    } as any;

    const storedResult = await resolveInboundEmailViewData({
      supabase: mockSupabaseStorageUrl,
      apiKey: '',
      row: {
        id: 'msg-1',
        provider_email_id: 're-1',
        html_body: '<p>画像です</p><img src="cid:pic_1" />',
        attachments: [
          {
            id: 'att-1',
            filename: 'pic.png',
            content_type: 'image/png',
            content_id: '<pic_1>',
            storage_path: 'owner1/re-1/att-1_pic.png',
            size: 1234,
          },
        ],
      },
    });
    assert(
      storedResult.resolved_html_body.includes('https://storage.example.com/signed/owner1/re-1/att-1_pic.png'),
      'Replaced cid with Storage signed URL',
    );
    assert(Boolean(storedResult.attachments[0].preview_url?.includes('storage.example.com')), 'Populated preview_url from Storage');
    assert(
      storedResult.attachments[0].download_url === '/api/inbox/email/messages/msg-1/attachments/att-1',
      'Populated authenticated proxy download_url',
    );

    // Retroactive fetch fallback when attachments column is absent/empty
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/emails/receiving/re-old/attachments')) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: 'old-att-1',
                  filename: 'retro.png',
                  content_type: 'image/png',
                  content_disposition: 'inline',
                  content_id: '<retro_cid>',
                  size: 4,
                  download_url: 'https://resend-cdn.example.com/retro.png',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'https://resend-cdn.example.com/retro.png') {
          return new Response(Uint8Array.from([137, 80, 78, 71]), {
            status: 200,
            headers: { 'Content-Type': 'image/png' },
          });
        }
        return new Response('not found', { status: 404 });
      }) as typeof fetch;

      const retroResult = await resolveInboundEmailViewData({
        supabase: mockSupabaseStorageUrl,
        apiKey: 're_test_key',
        row: {
          id: 'msg-old',
          provider_email_id: 're-old',
          html_body: '<img src="cid:retro_cid" />',
        },
      });
      assert(retroResult.attachments.length === 1, 'Fetched attachment retroactively from Resend');
      assert(
        retroResult.attachments[0].preview_url === 'data:image/png;base64,iVBORw==',
        'Converted retroactive Resend image into data URI',
      );
      assert(
        retroResult.resolved_html_body.includes('src="data:image/png;base64,iVBORw=="'),
        'Replaced cid in HTML retroactively',
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
    console.log('  ✓ resolveInboundEmailViewData (Storage + retroactive Resend) passed');
  }

  console.log('\n=== All Inbound Email Images & Attachments Tests Passed! ===');
}

runTests().catch((err) => {
  console.error('\n❌ Test execution failed:', err);
  process.exit(1);
});
