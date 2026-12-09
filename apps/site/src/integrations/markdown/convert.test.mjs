import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { load } from 'js-yaml';
import { convertPage } from './convert.mjs';
import markdownExport from './index.mjs';

const url = 'https://example.org/about/';
const page = (content) =>
  `<html><head><title>Example</title></head><body><header>Navigation</header><main id="main-content">${content}</main><footer>Updated today</footer></body></html>`;

test('exports event and publication dates from page headers as YYYY-MM-DD', () => {
  for (const headerClass of ['event__header', 'article__header']) {
    const result = convertPage(
      page(`<aside><time datetime="2026-01-01T00:00:00.000Z">Related date</time></aside>
        <header class="${headerClass}"><h1>Title</h1>
          <time datetime="2025-06-23T00:00:00.000Z">June 23, 2025</time>
        </header><p>Content</p>`),
      { url },
    );
    const frontmatter = result.match(/^---\n([\s\S]*?)\n---\n/);
    assert.equal(load(frontmatter[1]).date, '2025-06-23');
    assert.match(result.slice(frontmatter[0].length), /June 23, 2025/);
  }
  const listing = convertPage(
    page('<h1>Events</h1><time datetime="2025-06-23">Listed event date</time>'),
    { url },
  );
  assert.equal(
    load(listing.match(/^---\n([\s\S]*?)\n---\n/)[1]).date,
    undefined,
  );
});

test('moves page tags into YAML without collecting tags from related articles', () => {
  const result = convertPage(
    page(`<h1>Reception Desk</h1>
      <div data-markdown-tags='["BDC User Support", "Topic: data", "BDC User Support"]'>
        <a href="/tagged/BDC%20User%20Support">BDC User Support</a>
      </div>
      <p>Event details.</p>
      <aside><a href="/tagged/Other">Related article tag</a></aside>`),
    { url },
  );
  const frontmatter = result.match(/^---\n([\s\S]*?)\n---\n/);
  assert.deepEqual(load(frontmatter[1]), {
    title: 'Reception Desk',
    url,
    tags: ['BDC User Support', 'Topic: data'],
  });
  const body = result.slice(frontmatter[0].length);
  assert.doesNotMatch(body, /BDC User Support/);
  assert.match(body, /Event details/);
  assert.match(body, /Related article tag/);
});

test('exports semantic content, collapsed answers and absolute links without UI or HTML', () => {
  const html =
    page(`<h1>Title</h1><aside class="usa-in-page-nav">On this page</aside>
    <h2><button aria-controls="answer">Question?</button></h2><div id="answer" hidden>Answer</div>
    <p><a href="/help">Help</a> <img src="../photo.png" alt="Photo"></p>
    <astro-island><p>Rendered island</p></astro-island>
    <p>First<br>Second</p><script>secret()</script><style>.test{}</style>
    <button>Load more</button><svg><title>Icon</title></svg>`);
  const result = convertPage(html, { url });
  assert.match(result, /# Title/);
  assert.match(result, /## Question\?/);
  assert.match(result, /Answer/);
  assert.match(result, /\[Help\]\(https:\/\/example.org\/help\)/);
  assert.match(result, /!\[Photo\]\(https:\/\/example.org\/photo.png\)/);
  assert.match(result, /Rendered island/);
  assert.doesNotMatch(
    result,
    /Navigation|Updated today|On this page|secret|Load more|Icon|<\/?[a-z]/i,
  );
  assert.equal(result, convertPage(html, { url }));
});

test('exports tables without headers as Markdown and preserves code', () => {
  const result = convertPage(
    page(
      '<table><tr><td>A | B</td><td>C</td></tr></table><pre><code>const a = 1;</code></pre>',
    ),
    { url },
  );
  assert.match(result, /\| --- \| --- \|/);
  assert.match(result, /A \\\| B/);
  assert.match(result, /```\nconst a = 1;\n```/);
  assert.doesNotMatch(result, /<table|<br/);
});

test('exports every publication and client-only fellow details', () => {
  const collections = {
    fellows: [
      {
        name: 'Jane Doe',
        university: 'University',
        cohort: 'I',
        bio: 'Full biography',
        project: { title: 'Project', abstract: 'Full abstract' },
      },
    ],
    publications: Array.from({ length: 25 }, (_, i) => ({
      title: `Publication ${i}`,
      year: 2026,
      journalName: 'Journal',
      url: `https://example.org/p/${i}`,
    })),
  };
  const result = convertPage(
    page(
      '<astro-island component-export="FellowsGrid"></astro-island><section id="publications-explorer">First page only</section>',
    ),
    { url, collections },
  );
  assert.match(result, /Full biography/);
  assert.match(result, /Full abstract/);
  assert.match(result, /Publication 24/);
  assert.equal((result.match(/### \[Publication/g) || []).length, 25);
  assert.doesNotMatch(result, /First page only/);
});

test('fails on missing content but skips redirects', () => {
  assert.throws(() => convertPage('<html></html>', { url }), /Missing main/);
  assert.equal(
    convertPage('<meta http-equiv="refresh" content="0;url=/new">', { url }),
    null,
  );
  assert.throws(
    () =>
      convertPage(page('<section id="publications-explorer"></section>'), {
        url,
      }),
    /Missing publications/,
  );
});

test('escapes literal HTML-like text while retaining code samples', () => {
  const result = convertPage(
    page(
      '<p>Literal &lt;em&gt;word&lt;/em&gt;</p><pre><code>&lt;div&gt;</code></pre>',
    ),
    { url },
  );
  assert.match(result, /Literal \\<em>word\\<\/em>/);
  assert.match(result, /```\n<div>\n```/);
});

test('build hook writes nested files, removes stale output and consumes temporary data', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bdc-markdown-'));
  try {
    await mkdir(join(root, 'about'));
    await mkdir(join(root, 'markdown'));
    await mkdir(join(root, 'tagged', 'BDC User Support'), { recursive: true });
    await mkdir(join(root, 'markdown', 'tagged'), { recursive: true });
    await writeFile(
      join(root, 'markdown', 'tagged', 'old.md'),
      'old tag listing',
    );
    const tagListing = page('<h1>Tagged BDC User Support</h1>');
    await writeFile(
      join(root, 'tagged', 'BDC User Support', 'index.html'),
      tagListing,
    );
    await writeFile(join(root, 'markdown', 'stale.md'), 'stale');
    await writeFile(join(root, 'index.html'), page('<h1>Home</h1>'));
    await writeFile(join(root, '404.html'), page('<h1>Not found</h1>'));
    await writeFile(join(root, 'markdown', '404.md'), 'old error page');
    await writeFile(
      join(root, '404-help.html'),
      page('<h1>Error guidance</h1>'),
    );
    await mkdir(join(root, 'tagged-help'));
    await writeFile(
      join(root, 'tagged-help', 'index.html'),
      page('<h1>Tag help</h1>'),
    );
    await writeFile(join(root, 'about', 'index.html'), page('<h1>About</h1>'));
    await writeFile(join(root, '__markdown-collections.json'), '{}');
    const integration = markdownExport();
    const routes = [];
    integration.hooks['astro:config:setup']({
      command: 'dev',
      injectRoute: (route) => routes.push(route),
    });
    assert.equal(routes.length, 0);
    integration.hooks['astro:config:setup']({
      command: 'build',
      injectRoute: (route) => routes.push(route),
    });
    assert.equal(routes.length, 1);
    integration.hooks['astro:config:done']({
      config: { site: 'https://example.org' },
    });
    await integration.hooks['astro:build:done']({
      dir: pathToFileURL(`${root}/`),
      logger: { info() {} },
    });
    assert.match(
      await readFile(join(root, 'markdown', 'about.md'), 'utf8'),
      /url: https:\/\/example.org\/about\//,
    );
    await assert.rejects(
      readFile(join(root, 'markdown', 'about', 'index.md')),
      { code: 'ENOENT' },
    );
    await assert.rejects(readFile(join(root, '__markdown-collections.json')), {
      code: 'ENOENT',
    });
    await assert.rejects(readFile(join(root, 'markdown', 'stale.md')), {
      code: 'ENOENT',
    });
    await assert.rejects(readFile(join(root, 'markdown', '404.md')), {
      code: 'ENOENT',
    });
    assert.match(await readFile(join(root, '404.html'), 'utf8'), /Not found/);
    assert.match(
      await readFile(join(root, 'markdown', '404-help.md'), 'utf8'),
      /Error guidance/,
    );
    assert.match(
      await readFile(join(root, 'markdown', 'tagged-help.md'), 'utf8'),
      /Tag help/,
    );
    await assert.rejects(
      readFile(join(root, 'markdown', 'tagged', 'BDC User Support.md')),
      {
        code: 'ENOENT',
      },
    );
    await assert.rejects(readFile(join(root, 'markdown', 'tagged', 'old.md')), {
      code: 'ENOENT',
    });
    assert.equal(
      await readFile(
        join(root, 'tagged', 'BDC User Support', 'index.html'),
        'utf8',
      ),
      tagListing,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('writes YAML title and URL with safe escaping and a title fallback', () => {
  for (const [html, title] of [
    [page('<h1>A: "quoted" title #1</h1><p>Body</p>'), 'A: "quoted" title #1'],
    [page('<p>Body</p>'), 'Example'],
  ]) {
    const result = convertPage(html, { url });
    const frontmatter = result.match(/^---\n([\s\S]*?)\n---\n/);
    assert.ok(frontmatter);
    assert.deepEqual(load(frontmatter[1]), { title, url });
    assert.doesNotMatch(result.slice(frontmatter[0].length), /^Source:/m);
  }
});

test('exports form YAML with title first, page URL and no form UI or submitted values', () => {
  const title = 'Get Help Form';
  const fields = [
    {
      name: 'email',
      label: 'Email',
      type: 'default_requester',
      required: true,
    },
    {
      name: 'ticket_type',
      label: 'Assistance: type',
      type: 'default_ticket_type',
      required: true,
      choices: ['Login Issue', 'Other'],
    },
  ];
  const metadata = JSON.stringify({ fields }).replace(/"/g, '&quot;');
  for (const contents of [
    '',
    '<label>Email</label><input value="private@example.org"><button>Submit</button>',
  ]) {
    const result = convertPage(
      page(
        `<h1>Get Help</h1><p>Instructions</p><h2>Get Help Form</h2><form data-markdown-form="${metadata}">${contents}</form><p>After form</p>`,
      ),
      { url },
    );
    const block = result.match(/```form\n([\s\S]*?)```/);
    assert.ok(block);
    assert.deepEqual(load(block[1]), { title, url, fields });
    assert.match(block[1], /^title: /);
    assert.match(
      result,
      /Instructions[\s\S]*## Get Help Form[\s\S]*```form[\s\S]*After form/,
    );
    assert.doesNotMatch(result, /private@example.org|Submit|Form metadata/);
  }
});

test('links only the cloud credits form to its preceding heading ID', () => {
  const pageUrl = 'https://example.org/help/costs/';
  for (const id of [
    'cloud-credit-request-form',
    'updated-cloud-credits-section',
    '',
  ]) {
    const result = convertPage(
      page(`<h1 id="costs">Costs</h1>
        <h2 id="${id}">Cloud Credit Request Form</h2>
        <p>Application guidance</p>
        <astro-island><form data-analytics-form="Usage Costs/Cloud Credits" data-markdown-form='{"fields":[]}'></form></astro-island>
        <h2 id="newsletter">Newsletter</h2>
        <form data-markdown-form='{"fields":[]}'></form>`),
      { url: pageUrl },
    );
    const forms = [...result.matchAll(/```form\n([\s\S]*?)```/g)].map((block) =>
      load(block[1]),
    );
    assert.deepEqual(forms, [
      {
        title: 'Cloud Credit Request Form',
        url: id ? `${pageUrl}#${id}` : pageUrl,
        fields: [],
      },
      { title: 'Newsletter', url: pageUrl, fields: [] },
    ]);
    assert.equal(load(result.match(/^---\n([\s\S]*?)\n---\n/)[1]).url, pageUrl);
  }
});

test('places optional consent documentation after fields without changing the schema', () => {
  const note = 'The final consent checkbox must be selected on the website.';
  const fields = [
    {
      name: 'cf_consent',
      label: 'Cloud Credits consent',
      type: 'custom_checkbox',
      required: true,
    },
  ];
  for (const formNote of [note, undefined]) {
    const metadata = JSON.stringify({ fields, note: formNote }).replace(
      /"/g,
      '&quot;',
    );
    const result = convertPage(
      page(`<form data-markdown-form="${metadata}"></form><p>After form</p>`),
      { url },
    );
    const block = result.match(/```form\n([\s\S]*?)```/);
    assert.ok(block);
    assert.deepEqual(load(block[1]), { title: 'Example', url, fields });
    if (formNote) {
      assert.ok(result.indexOf(note) > result.indexOf(block[0]));
      assert.ok(result.indexOf(note) < result.indexOf('After form'));
    } else {
      assert.ok(!result.includes(note));
    }
  }
});

test('derives each form title from its preceding heading across island wrappers', () => {
  const form = `<astro-island><form data-markdown-form='{"fields":[]}'><h3>Internal UI heading</h3></form></astro-island>`;
  const result = convertPage(
    page(`<h1>Help</h1>
      <section><h2>Get <em>Help</em>: Form</h2><p>Instructions</p>${form}</section>
      <section><div><h2>Never miss an update</h2></div>
        <nav><h3>Navigation</h3></nav><h3 aria-hidden="true">Hidden</h3>${form}
      </section>`),
    { url },
  );
  const blocks = [...result.matchAll(/```form\n([\s\S]*?)```/g)];
  assert.deepEqual(
    blocks.map((block) => load(block[1]).title),
    ['Get Help: Form', 'Never miss an update'],
  );
  for (const block of blocks) assert.match(block[1], /^title: /);
});

test('uses the website heading regardless of any title in form metadata', () => {
  for (const title of ['Freshdesk: Help', null, undefined, '  ']) {
    const metadata = JSON.stringify({ title, fields: [] }).replace(
      /"/g,
      '&quot;',
    );
    const result = convertPage(
      page(
        `<h2>Page heading</h2><form data-markdown-form="${metadata}"></form>`,
      ),
      { url },
    );
    const block = result.match(/```form\n([\s\S]*?)```/);
    assert.ok(block);
    assert.match(block[1], /^title: /);
    assert.equal(load(block[1]).title, 'Page heading');
  }
});

test('exports HTML-linked descriptions before removing form content', () => {
  const result = convertPage(
    page(`<h2>Get Help Form</h2>
      <p id="intro">Help with <strong>BDC</strong>: access.</p>
      <form aria-describedby="intro missing detail" data-markdown-form='{"fields":[]}'>
        <p id="detail" class="usa-sr-only">Describe your
 issue.</p>
        <p>Generic form instructions</p><input value="private value">
      </form>`),
    { url },
  );
  const block = result.match(/```form\n([\s\S]*?)```/);
  assert.ok(block);
  assert.deepEqual(load(block[1]), {
    title: 'Get Help Form',
    description: 'Help with BDC: access. Describe your issue.',
    url,
    fields: [],
  });
  assert.match(block[1], /^title: [^\n]+\ndescription: /);
  assert.doesNotMatch(block[1], /Generic form instructions|private value/);
});

test('omits descriptions when HTML has no usable linked description', () => {
  for (const describedBy of ['', 'missing', 'empty']) {
    const result = convertPage(
      page(`<h2>Signup</h2><p id="empty">  </p>
        <form aria-describedby="${describedBy}" data-markdown-form='{"fields":[]}'></form>`),
      { url },
    );
    const block = result.match(/```form\n([\s\S]*?)```/);
    assert.ok(block);
    assert.equal(Object.hasOwn(load(block[1]), 'description'), false);
  }
});
