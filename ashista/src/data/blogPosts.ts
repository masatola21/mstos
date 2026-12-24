export interface BlogPost {
  slug: string;
  legacyFilename?: string;
  title: string;
  description: string;
  category: string;
  publishedAt: string;
  updatedAt?: string;
  eyecatchImage: string;
  videoUrl?: string;
  keywords: string[];
  bodyHtml: string;
}

export const ASHISTA_BLOG_AREA_TAGS = {
  default: '【大垣市】',
  mizuhoHozumi: '【瑞穂市・穂積】',
} as const;

export type AshistaBlogAreaTag = (typeof ASHISTA_BLOG_AREA_TAGS)[keyof typeof ASHISTA_BLOG_AREA_TAGS];

export function applyBlogTitleAreaTag(
  rawTitle: string,
  areaTag: AshistaBlogAreaTag = ASHISTA_BLOG_AREA_TAGS.default,
): string {
  const trimmed = String(rawTitle || '').trim();
  if (!trimmed) return '';
  const withoutExisting = trimmed.replace(/(?:【(?:大垣市|瑞穂市・穂積)】)+$/g, '').trim();
  return `${withoutExisting}${areaTag}`;
}

export const BLOG_POSTS: BlogPost[] = [
  {
    slug: 'ogaki-seino-seizenseiri-guide',
    title: '生前整理・実家の片付け｜親と家族が無理なく進めるコツと支援活用【大垣市】',
    description:
      '大垣市・西濃エリアで増えている「生前整理・実家の片付け」のご相談。親子で揉めずに進める3ステップと、介護保険外サービス（アシスタ大垣）の活用方法をフミばあちゃん第6話とあわせて解説します。',
    category: '生前整理・実家の片付け',
    publishedAt: '2026-12-15',
    eyecatchImage: '/images/legacy/item-organization-1.jpg',
    videoUrl: 'https://www.youtube.com/watch?v=O6_rBdGgPEw',
    keywords: ['大垣 生前整理', '西濃 実家の片付け', '高齢者 荷物整理', '施設 引っ越し 準備'],
    bodyHtml: `
      <p>「実家の荷物が増えてきて心配だけれど、親に『片付けよう』と言うと嫌がられてしまう」「遠方に住んでいて、週末だけではとても片付けが終わらない」――大垣市・西濃エリアでも、こうした<strong>生前整理・実家の片付け</strong>に関するご相談が急増しています。</p>
      <p>生前整理は、単にモノを捨てる作業ではありません。これから先の暮らしを安全・快適にし、ご家族の負担も軽くするための「前向きな暮らしの整え直し」です。</p>

      <h2>1. 生前整理・実家の片付けが「今」大切な理由</h2>
      <p>足腰が弱くなってから、あるいは急な入院・施設入所が決まってから片付けを始めようとすると、ご本人にもご家族にも大きな心身の負担がかかります。</p>
      <ul>
        <li><strong>転倒事故の予防：</strong>廊下や居間に置かれた荷物を減らすことで、家の中でのつまずき・転倒リスクを下げられます。</li>
        <li><strong>探し物・手続きの安心：</strong>通帳や保険証券、お薬手帳などの大事な書類を整理しておくことで、万が一の際もご家族が困りません。</li>
        <li><strong>施設への引っ越し準備がスムーズに：</strong>「何を持っていくか」「何を手放すか」を少しずつ決めておくと、環境の変化によるストレスも和らぎます。</li>
      </ul>

      <h2>2. 親子で揉めずに進める3つのステップ</h2>
      <h3>ステップ①：「全部捨てる」ではなく「使う・残す」から選ぶ</h3>
      <p>いきなり「いらない物を捨てよう」と切り出すと、親御さんは大切な思い出まで否定された気持ちになりがちです。まずは「毎日使っているもの」「これからも手元に置きたい大切なもの」を一緒に選ぶところから始めましょう。</p>

      <h3>ステップ②：1回60分〜90分・1か所だけと決めて進める</h3>
      <p>押し入れ全体や部屋丸ごとを一度に片付けようとすると、途中で疲れて手が止まってしまいます。「今日は玄関だけ」「今日は食器棚の1段だけ」と小さく区切るのが長続きのコツです。</p>

      <h3>ステップ③：重い家具の移動や仕分けは「第三者」の手を借りる</h3>
      <p>ご家族同士だと遠慮がなくなって言い合いになりやすい場面でも、アシスタメンバーのような第三者が間に入ることで、お話を伺いながら穏やかに作業が進むケースが多くあります。また、高い所の荷物出しや家具の移動など力仕事も安全にお任せいただけます。</p>

      <h2>3. 大垣市・西濃エリアでのアシスタ大垣のサポート内容</h2>
      <p>アシスタ大垣では、大垣市・海津市・養老町・垂井町・関ケ原町・神戸町・輪之内町・安八町・揖斐川町・大野町・池田町の西濃全域と、瑞穂市（旧穂積町）で、以下のような生前整理・片付け支援を行っています。</p>
      <ul>
        <li>ご本人・ご家族と相談しながらの<strong>荷物整理・仕分け補助</strong></li>
        <li>使わなくなった<strong>家具の移動・模様替え</strong></li>
        <li><strong>不用品整理</strong>のサポート・ごみ出し代行</li>
        <li><strong>老人ホーム・施設への引っ越し準備</strong>（荷造り・搬入後の整理）</li>
        <li>作業後の<strong>ご家族へのメール報告</strong>（遠方のご家族も安心）</li>
      </ul>
      <p>「まずは60分だけ試してみたい」「ケアマネジャーと相談しながら進めたい」という方も、お電話（090-6807-3419）または公式LINEからお気軽にご相談ください。</p>
    `,
  },
  {
    slug: 'kaigo-hokengai-types',
    legacyFilename: '2025-06-09.html',
    title: '介護保険外サービスの種類とアシスタの位置づけ【大垣市】',
    description:
      '介護保険でカバーされない生活支援を補う「介護保険外サービス」の4つの種類と、その中でアシスタ大垣が担う役割・メリットを分かりやすく解説します。',
    category: '介護保険外サービスの基礎',
    publishedAt: '2025-06-09',
    eyecatchImage: '/images/hero-accompany.jpg',
    keywords: ['介護保険外サービス', '生活支援サービス', '介護補助', 'アシスタ大垣'],
    bodyHtml: `
      <h2>介護保険外サービスとは？</h2>
      <p>介護保険制度では、要介護や要支援の認定を受けた人が利用できる介護サービスがありますが、すべての支援が保険適用になるわけではありません。</p>
      <p>介護保険でカバーされないサービスを「介護保険外サービス」と呼びます。これには、高齢者やその家族が必要とする生活支援や、介護の補完として活用できるサービスが含まれます。</p>
      <p>介護保険外サービスは、公的支援に依存せず、利用者が自由に選択できる点が特徴です。利用者のニーズに応じて柔軟に対応できるため、保険適用の介護サービスと組み合わせて活用することで、より充実した介護環境を実現できます。</p>

      <h2>介護保険外サービスの4つの種類</h2>
      <p>介護保険外サービスは大きく4つのカテゴリーに分けられます。それぞれのカテゴリーには、日常生活に役立つサービスが多く含まれています。</p>

      <h3>① 生活支援サービス</h3>
      <p>日常的な生活をサポートするサービスです。掃除や洗濯、料理、買い物代行など、高齢者が自宅で快適に暮らすために必要なサポートが含まれます。また、通院の付き添いや見守りサービスもこのカテゴリーに含まれます。</p>

      <h3>② 介護補助サービス</h3>
      <p>介護保険ではカバーできない部分を補完するサービスです。例えば、夜間や長時間の見守りが必要な場合や、制度の枠を超えた柔軟なサポートが含まれます。</p>

      <h3>③ 健康維持・予防サービス</h3>
      <p>健康維持や介護予防を目的としたサービスです。シニア向けの運動プログラムや栄養指導、健康相談などが提供され、高齢者が自立した生活を維持するための支援が行われます。</p>

      <h3>④ 施設・住居関連サービス</h3>
      <p>高齢者が安全で快適に暮らせるように、住環境を整えるサービスです。バリアフリー改修や住まいのメンテナンスなどが含まれます。</p>

      <h2>アシスタはどこに位置する？</h2>
      <p>アシスタ大垣は、上記の介護保険外サービスの中でも<strong>「生活支援サービス」や「介護補助サービス」</strong>の範疇に当たります。日常の些細な困りごとを解決するサポートを行っており、介護保険ではカバーできない部分を補うサービスを提供しています。</p>
      <p>例えば、自宅で快適に過ごせるような掃除や家事のサポート、外出が不安な方への通院付き添いや買い物代行、夜間の見守りなどにも対応し、ご家族の負担を軽減する手助けをしています。</p>

      <h2>アシスタの特徴とメリット</h2>
      <ul>
        <li><strong>すぐに利用できる：</strong>介護保険外サービスのため、ケアプランの作成待ちがなく、利用したいと思ったタイミングですぐに相談・利用できます。</li>
        <li><strong>柔軟な対応：</strong>定期的なサポートはもちろん、スポット（都度）での依頼も可能で、ライフスタイルに合わせた利用ができます。</li>
        <li><strong>家族の負担軽減：</strong>同居家族分の家事や長時間の付き添いなどを外部に頼めるため、ご家族の負担を大きく減らせます。</li>
      </ul>

      <h2>まとめ</h2>
      <p>介護保険外サービスは、介護保険では対応できない部分を補完し、高齢者やその家族にとって重要な選択肢となります。「介護までは必要ないけれど、ちょっとしたサポートがほしい」と思った時に、ぜひアシスタ大垣をご活用ください。</p>
    `,
  },
  {
    slug: 'kaigo-hokengai-merit-cases',
    legacyFilename: 'dummy03.html',
    title: '介護保険外サービスのメリットと利用事例〜高齢者と家族が知っておきたいポイント【大垣市】',
    description:
      '必要な時にすぐ使える介護保険外サービスの3つのメリットと、一人暮らしの見守り・買い物代行・旅行付き添い・緊急時の家事代行など4つの利用事例をご紹介します。',
    category: '利用事例・活用法',
    publishedAt: '2025-05-20',
    eyecatchImage: '/images/legacy/pxt00012116890301.jpg',
    keywords: ['介護保険外サービス メリット', '利用事例', '見守り', '買い物代行'],
    bodyHtml: `
      <h2>1. はじめに｜介護保険外サービスとは？</h2>
      <p>高齢化社会が進む中で、高齢者やその家族にとって必要不可欠な「介護サービス」。しかし、公的な介護保険だけではカバーしきれないニーズが多いのが現実です。そんなときに活用したいのが「介護保険外サービス」です。公的介護保険の対象外となる家事代行、移動サポート、買い物代行、見守りなど、さまざまな形で高齢者の生活を支援します。</p>

      <h2>2. 介護保険外サービスの3つのメリット</h2>
      <h3>2-1. 必要なときに必要な支援が受けられる</h3>
      <p>公的介護保険を利用するには、要介護認定の申請やケアプランの作成が必要です。そのため、急に支援が必要な状況が生じた場合、すぐには利用できないことがあります。一方、保険外サービスは手続きがシンプルで、突然の体調不良で掃除ができなくなった時や急な通院が必要になった時にも迅速に支援を受けられます。</p>

      <h3>2-2. サービス内容の自由度が高い</h3>
      <p>利用者やご家族の希望に応じて柔軟に内容をカスタマイズできます。公的介護保険ではカバーされない趣味・娯楽の同行、お墓参り、旅行の付き添い、重い荷物を伴う買い物代行なども依頼可能です。</p>

      <h3>2-3. 公的保険サービスと併用可能</h3>
      <p>日中は公的な訪問介護やデイサービスを利用し、夜間や休日は保険外サービスの見守りや買い物代行を組み合わせることで、ライフスタイルや家族の状況に応じた切れ目のない支援体制を整えられます。</p>

      <h2>3. 介護保険外サービスの利用事例</h2>
      <ul>
        <li><strong>一人暮らしの見守りサービス（75歳・Aさん）：</strong>遠方に住むご家族の不安を軽減するため、定期訪問と毎回のご家族へのメール報告を活用。ご本人にも安心感が生まれました。</li>
        <li><strong>買い物代行サービス（78歳・Bさん）：</strong>足腰が弱く重い荷物を持てないため、週2回の買い物代行を利用。無理なく自宅での生活を継続できています。</li>
        <li><strong>旅行・外出の付き添い（80歳・Cさん）：</strong>足に不安がある中でも家族旅行に参加したいという希望を、移動・現地同行のサポートで実現。</li>
        <li><strong>緊急時の家事代行（78歳・Dさん）：</strong>ご家族の急な出張で1週間家を空ける間、掃除や食事準備を代行し、普段通りの生活を維持できました。</li>
      </ul>

      <h2>4. 選び方のポイントとまとめ</h2>
      <p>保険外サービスを選ぶ際は、運営会社の信頼性、柔軟な対応力、料金体系（追加料金やキャンセル規定の明確さ）を確認することが大切です。アシスタ大垣では料金・キャンセル規定を明確に公開し、ご希望に応じて訪問後のご家族報告にも対応しています。</p>
    `,
  },
  {
    slug: 'kaigo-hoken-can-and-cannot',
    legacyFilename: 'dummy02.html',
    title: '介護保険で「できること」と「できないこと」【大垣市】',
    description:
      '公的介護保険の代表的なサービス内容と、制度上「できないこと（家族分の家事・草むしり・ペットの散歩・長時間の見守り等）」を整理して解説します。',
    category: '制度解説',
    publishedAt: '2025-05-15',
    eyecatchImage: '/images/legacy/pxt00011958007901.jpg',
    keywords: ['介護保険 できること できないこと', '生活援助', '介護保険外サービス'],
    bodyHtml: `
      <h2>はじめに</h2>
      <p>「介護保険って便利だけれど、どこまで対応できるの？」と感じている方は多いのではないでしょうか。介護保険は高齢者の暮らしを支える公的な制度ですが、すべてのニーズに対応できるわけではありません。</p>

      <h2>介護保険でできること（代表的なサービス）</h2>
      <ul>
        <li><strong>訪問看護：</strong>看護師などによる医療ケアや服薬管理。</li>
        <li><strong>居宅介護（ホームヘルプ）：</strong>要介護者本人に対する身体介護（入浴・排せつ・食事介助）や必要最低限の生活援助。</li>
        <li><strong>通所介護（デイサービス）：</strong>日中の施設でのリハビリやレクリエーション。</li>
        <li><strong>短期入所（ショートステイ）：</strong>介護者の休養などのための短期間の施設入所。</li>
        <li><strong>福祉用具貸与・住宅改修：</strong>手すり・車椅子レンタルや段差解消。</li>
      </ul>

      <h2>介護保険でできないこと</h2>
      <p>介護保険には「本人の日常生活に必要最低限の援助」という明確なルールがあるため、以下の内容は原則として対象外となります。</p>
      <ul>
        <li><strong>① 本人以外の援助：</strong>同居しているご家族の分の食事作りや洗濯、共有スペースの掃除。</li>
        <li><strong>② 日常的な家事の範囲を超える行為：</strong>大掃除、窓拭き、家具の移動、生前整理など。</li>
        <li><strong>③ 日常生活に直結しないと判断される行為：</strong>庭の草むしり、雪かき、ペットのお世話・散歩、お墓参りや趣味の外出。</li>
        <li><strong>④ 嗜好品の買い物や長時間の見守り：</strong>お菓子などの嗜好品のみの買い物や、夜間・長時間の見守り対応。</li>
      </ul>

      <h2>介護保険外サービスとの上手な組み合わせ</h2>
      <p>介護保険でできることはしっかり制度を活用しつつ、制度では対応できない「草むしり」「同居家族分の家事」「病院の長時間付き添い」「生前整理」などをアシスタ大垣のような介護保険外サービスで補うことで、ご本人もご家族も無理のない暮らしを続けられます。</p>
    `,
  },
  {
    slug: 'why-kaigo-hokengai-needed',
    legacyFilename: 'dummy01.html',
    title: '介護保険制度からみる介護保険外サービスの必要性【大垣市】',
    description:
      '介護保険と介護保険外サービスの違い、料金や利用タイミングの考え方、そして国が介護保険外サービスの活用を推奨している背景を詳しく解説します。',
    category: '制度解説',
    publishedAt: '2025-05-10',
    eyecatchImage: '/images/legacy/1-min-6.jpg',
    keywords: ['介護保険制度', '介護保険外サービス 必要性', 'ケアマネジャー 連携'],
    bodyHtml: `
      <h2>1. 介護保険と介護保険外サービスの違い</h2>
      <p>介護保険は「高齢者の介護を社会全体で支え合う仕組み」として2000年に施行された公的制度で、有資格者のヘルパーが身体介護や必要最低限の生活援助を行います（原則1〜3割負担）。</p>
      <p>一方、介護保険外サービスは完全自費のサービスですが、資格要件にとらわれない生活支援（買い物代行、掃除、お話相手、外出付き添い、力仕事など）を柔軟に提供できる点が特徴です。</p>

      <h2>2. 介護保険と介護保険外、どちらを使うべき？</h2>
      <p>結論として、<strong>介護保険サービスが使える内容はまず介護保険を優先し、保険の枠を使い切った場合や、以下の2つのケースでは介護保険外サービスを活用する</strong>のが最も合理的です。</p>
      <ul>
        <li><strong>今すぐ解決したい課題がある場合：</strong>介護保険はケアプラン作成などの手続き上、開始まで時間がかかることがありますが、保険外サービスはすぐにご相談・利用が可能です。</li>
        <li><strong>介護保険適用外だが、どうしても解決したい課題がある場合：</strong>同居家族分の家事、庭の草取り、長時間の病院付き添い、趣味や旅行の同行などは保険外サービスの出番です。</li>
      </ul>

      <h2>3. 介護保険外サービスの将来性とアシスタの役割</h2>
      <p>介護人材不足が深刻化する中、国も「身体介護など専門性が必要な部分は介護保険で、それ以外の生活支援は地域の多様な担い手や保険外サービスで支える」方向を推進しています。</p>
      <p>アシスタ大垣では、学生・主婦・アクティブシニアなどの地域の力を活かし、ケアマネジャーやご家族と連携しながら「必要な時にすぐ頼れる」地域の生活支援パートナーを目指しています。</p>
    `,
  },
];

function normalizePublishedDate(raw?: string | null): string {
  const target = String(raw || '').trim();
  const m = target.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
  if (!m) return '2026-12-15';
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

export function splitJapaneseTitleSegments(rawTitle: string): string[] {
  const title = String(rawTitle || '').trim();
  if (!title) return [];

  const isKanjiOrKanaWordChar = (ch: string) =>
    /[\u4E00-\u9FFF\u30A1-\u30FCa-zA-Z0-9」』】）]/.test(ch);
  const isWordStartChar = (ch: string) =>
    /[\u4E00-\u9FFF\u30A1-\u30FCa-zA-Z0-9「『【（]/.test(ch);
  const afterBreakPunct = new Set(['、', '。', '，', '．', '！', '？', '｜', '|', '：', ':', '／', '/', '・']);
  const beforeBreakChars = new Set(['〜', '～', '「', '『', '【', '（']);
  const openBracketToClose: Record<string, string> = {
    '「': '」',
    '『': '』',
    '【': '】',
    '（': '）',
  };
  const twoCharParticles = ['での', 'から', 'まで', 'への', 'との', 'より'];
  const singleParticles = new Set(['の', 'と', 'が', 'は', 'を', 'に', 'で', 'へ', 'や']);

  const segments: string[] = [];
  let buf = '';
  let bracketDepth = 0;

  for (let i = 0; i < title.length; i++) {
    const ch = title[i];
    const next = title[i + 1] || '';

    if (ch === '\n' || ch === '\r') {
      if (buf.trim()) segments.push(buf);
      buf = '';
      continue;
    }

    // Break BEFORE opening wave/bracket if previous buffer has content
    if (bracketDepth === 0 && beforeBreakChars.has(ch) && buf.length >= 2) {
      const lastBufChar = buf[buf.length - 1];
      if (!afterBreakPunct.has(lastBufChar) && !/\s/.test(lastBufChar)) {
        segments.push(buf);
        buf = '';
      }
    }

    if (openBracketToClose[ch]) {
      bracketDepth += 1;
    } else if (Object.values(openBracketToClose).includes(ch) && bracketDepth > 0) {
      bracketDepth -= 1;
    }

    buf += ch;

    // Break AFTER spaces
    if (/\s/.test(ch)) {
      if (buf.trim()) segments.push(buf);
      buf = '';
      continue;
    }

    // Do not break inside short bracketed spans
    if (bracketDepth > 0) {
      continue;
    }

    // Break AFTER strong punctuation/separators (keeping punctuation at end of preceding phrase)
    if (afterBreakPunct.has(ch)) {
      segments.push(buf);
      buf = '';
      continue;
    }

    if (!next || afterBreakPunct.has(next) || Object.values(openBracketToClose).includes(next)) {
      continue;
    }

    // Break AFTER multi-char phrase particles (e.g. での, から, まで) when followed by a word start
    const matchedTwo = twoCharParticles.find((p) => buf.endsWith(p));
    if (matchedTwo && buf.length >= matchedTwo.length + 2 && isWordStartChar(next)) {
      segments.push(buf);
      buf = '';
      continue;
    }

    // Break AFTER single Japanese case particle preceded by Kanji/Katakana/Alnum/ClosingBracket
    if (singleParticles.has(ch) && buf.length >= 3 && isWordStartChar(next)) {
      const prevChar = buf[buf.length - 2];
      if (isKanjiOrKanaWordChar(prevChar)) {
        segments.push(buf);
        buf = '';
      }
    }
  }

  if (buf) segments.push(buf);
  return segments;
}

export function sanitizeArticleBodyHtml(rawHtml: string): string {
  const cleaned = String(rawHtml || '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<(script|style|template|noscript|textarea|title)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, '')
    .replace(/<\/?(html|head|body|main|article|header|footer)\b[^>]*>/gi, '');

  const VOID_TAGS = new Set([
    'area',
    'base',
    'br',
    'col',
    'embed',
    'hr',
    'img',
    'input',
    'link',
    'meta',
    'param',
    'source',
    'track',
    'wbr',
  ]);

  const BALANCED_TAGS = new Set([
    'div',
    'section',
    'aside',
    'ul',
    'ol',
    'li',
    'dl',
    'dt',
    'dd',
    'blockquote',
    'figure',
    'figcaption',
    'table',
    'thead',
    'tbody',
    'tfoot',
    'tr',
    'td',
    'th',
    'p',
    'pre',
    'code',
    'details',
    'summary',
    'form',
    'a',
    'strong',
    'em',
    'b',
    'i',
    'u',
    's',
    'span',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
  ]);

  const stack: string[] = [];
  const tokenRegex = /<\/?([a-zA-Z0-9]+)(?:\s[^<>]*?)?\/?>/g;
  let output = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(cleaned)) !== null) {
    output += cleaned.slice(lastIndex, match.index);
    const fullTag = match[0];
    const tagName = match[1].toLowerCase();
    const isClosing = fullTag.startsWith('</');
    const isSelfClosing = fullTag.endsWith('/>') || VOID_TAGS.has(tagName);

    if (BALANCED_TAGS.has(tagName)) {
      if (isClosing) {
        const idx = stack.lastIndexOf(tagName);
        if (idx !== -1) {
          while (stack.length > idx) {
            const popped = stack.pop()!;
            output += `</${popped}>`;
          }
        }
        // Ignore stray unmatched closing tags so they cannot close ancestor wrappers
      } else if (!isSelfClosing) {
        stack.push(tagName);
        output += fullTag;
      } else {
        output += fullTag;
      }
    } else {
      output += fullTag;
    }

    lastIndex = tokenRegex.lastIndex;
  }

  output += cleaned.slice(lastIndex);
  while (stack.length > 0) {
    output += `</${stack.pop()}>`;
  }
  return output;
}

export function toAbsoluteImageUrl(imagePath: string, siteUrl = 'https://ashista.mstcorp.info'): string {
  const trimmed = String(imagePath || '').trim();
  if (!trimmed) return `${siteUrl}/images/hero-accompany.jpg`;
  if (/^http:\/\/ashista\.mstcorp\.info/i.test(trimmed)) {
    return trimmed.replace(/^http:\/\//i, 'https://');
  }
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `${siteUrl.replace(/\/$/, '')}${trimmed.startsWith('/') ? trimmed : `/${trimmed}`}`;
}

function isRowPublished(status?: unknown, publishStatus?: unknown): boolean {
  const s1 = String(status || '').trim();
  const s2 = String(publishStatus || '').trim();
  return ['公開', 'published', '公開済み'].includes(s1) || ['公開', 'published', '公開済み'].includes(s2);
}

function mapSupabaseRowToBlogPost(row: any): BlogPost | null {
  const payload = row?.payload && typeof row.payload === 'object' ? row.payload : {};
  if (!isRowPublished(row?.status, payload.publishStatus)) {
    return null;
  }
  const slug = String(payload.slug || row?.id || '').trim();
  const title = String(row?.title || payload.metaTitle || '').trim();
  const bodyHtml = String(payload.bodyHtml || payload.body || payload.content || '').trim();
  if (!slug || !title || !bodyHtml) return null;

  const keywords: string[] = Array.isArray(payload.keywords)
    ? payload.keywords.map((k: any) => String(k || '').trim()).filter(Boolean)
    : typeof payload.keyword === 'string' && payload.keyword.trim()
      ? payload.keyword.split(/[,、]/).map((k: string) => k.trim()).filter(Boolean)
      : [];

  const eyecatch = String(
    payload.eyecatchImage || payload.thumbnailUrl || payload.heroImage || payload.image || '',
  ).trim();

  return {
    slug,
    title,
    description: String(payload.metaDescription || payload.description || payload.excerpt || '').trim(),
    category: String(payload.category || '大垣・西濃の暮らし情報').trim(),
    publishedAt: normalizePublishedDate(payload.publishedDate || payload.publishedAt || row?.created_at),
    updatedAt: typeof row?.updated_at === 'string' ? row.updated_at.slice(0, 10) : undefined,
    eyecatchImage: eyecatch || '/images/hero-accompany.jpg',
    videoUrl: typeof payload.videoUrl === 'string' && payload.videoUrl.trim() ? payload.videoUrl.trim() : undefined,
    keywords,
    bodyHtml: sanitizeArticleBodyHtml(bodyHtml),
  };
}

async function fetchRemoteAshistaPosts(): Promise<BlogPost[]> {
  const env = (typeof import.meta !== 'undefined' ? (import.meta as any).env : undefined) || {};
  const procEnv = typeof process !== 'undefined' ? process.env : {};

  const supabaseUrl = String(
    env.PUBLIC_SUPABASE_URL ||
      env.NEXT_PUBLIC_SUPABASE_URL ||
      procEnv.PUBLIC_SUPABASE_URL ||
      procEnv.SUPABASE_URL ||
      '',
  )
    .trim()
    .replace(/\/+$/, '');

  const supabaseAnonKey = String(
    env.PUBLIC_SUPABASE_ANON_KEY ||
      env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      procEnv.PUBLIC_SUPABASE_ANON_KEY ||
      procEnv.SUPABASE_ANON_KEY ||
      '',
  ).trim();

  if (supabaseUrl && supabaseAnonKey) {
    try {
      const endpoint =
        `${supabaseUrl}/rest/v1/mst_ai_acquisition_records` +
        `?record_type=eq.ashista_article&select=id,title,status,payload,created_at,updated_at&order=updated_at.desc&limit=200`;
      const resp = await fetch(endpoint, {
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${supabaseAnonKey}`,
          Accept: 'application/json',
        },
      });
      if (resp.ok) {
        const rows = await resp.json().catch(() => []);
        if (Array.isArray(rows)) {
          return rows.map(mapSupabaseRowToBlogPost).filter((p): p is BlogPost => Boolean(p));
        }
      }
    } catch {
      // Fallback gracefully when build environment is offline
    }
  }

  const apiBase = String(env.PUBLIC_ASHISTA_API_BASE || procEnv.PUBLIC_ASHISTA_API_BASE || '')
    .trim()
    .replace(/\/+$/, '');
  if (apiBase) {
    try {
      const resp = await fetch(`${apiBase}/api/ashista/articles/public`, {
        headers: { Accept: 'application/json' },
      });
      if (resp.ok) {
        const data = (await resp.json().catch(() => ({}))) as { articles?: any[] };
        if (Array.isArray(data.articles)) {
          return data.articles
            .filter((a) => a && a.slug && a.title && a.bodyHtml)
            .map((a) => ({
              slug: String(a.slug),
              title: String(a.title),
              description: String(a.description || ''),
              category: String(a.category || '大垣・西濃の暮らし情報'),
              publishedAt: normalizePublishedDate(a.publishedAt),
              updatedAt: typeof a.updatedAt === 'string' ? a.updatedAt.slice(0, 10) : undefined,
              eyecatchImage: String(a.eyecatchImage || '/images/hero-accompany.jpg'),
              videoUrl: a.videoUrl ? String(a.videoUrl) : undefined,
              keywords: Array.isArray(a.keywords) ? a.keywords.map(String) : [],
              bodyHtml: sanitizeArticleBodyHtml(String(a.bodyHtml)),
            }));
        }
      }
    } catch {
      // Fallback gracefully
    }
  }

  return [];
}

export async function getAllBlogPosts(): Promise<BlogPost[]> {
  const remotePosts = await fetchRemoteAshistaPosts();
  const bySlug = new Map<string, BlogPost>();
  for (const post of BLOG_POSTS) {
    bySlug.set(post.slug, { ...post, bodyHtml: sanitizeArticleBodyHtml(post.bodyHtml) });
  }
  for (const remote of remotePosts) {
    const existing = bySlug.get(remote.slug);
    const merged = existing ? { ...existing, ...remote } : remote;
    bySlug.set(remote.slug, { ...merged, bodyHtml: sanitizeArticleBodyHtml(merged.bodyHtml) });
  }
  return Array.from(bySlug.values()).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

export function getPostBySlug(slug: string): BlogPost | undefined {
  return BLOG_POSTS.find((p) => p.slug === slug);
}

export async function getLatestPosts(count = 3): Promise<BlogPost[]> {
  const all = await getAllBlogPosts();
  return all.slice(0, count);
}
