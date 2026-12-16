export interface TroubleGroup {
  id: string;
  number: string;
  title: string;
  subtitle: string;
  description: string;
  examples: string[];
  image: string;
  href: string;
}

export interface DailyHighlight {
  number: string;
  title: string;
  subtitle: string;
  examples: string;
  bullets: string[];
  image: string;
  anchor: string;
}

export const DAILY_HIGHLIGHTS: DailyHighlight[] = [
  {
    number: '01',
    title: '買い物付き添い・代行',
    subtitle: 'スーパー・ドラッグストアなど',
    examples: 'スーパー・ドラッグストアへの同行、重い荷物の持ち帰り、日用品の買い出し代行',
    bullets: ['スーパー・ドラッグストアへの同行', '重い荷物の持ち帰り補助', '日用品・食料品の買い物代行'],
    image: '/images/services/shopping.jpg',
    anchor: '/services/#outing',
  },
  {
    number: '02',
    title: '病院付き添い・薬受取',
    subtitle: '通院同行・受付・処方薬',
    examples: '通院の同行、待合・受付サポート、診察結果のメモ、処方薬の受け取り代行',
    bullets: ['通院の同行・受付・待合サポート', '診察内容のメモ・ご家族への共有', '薬局での処方薬受け取り代行'],
    image: '/images/services/hospital.jpg',
    anchor: '/services/#outing',
  },
  {
    number: '03',
    title: '掃除・料理などの家事',
    subtitle: '同居家族ありのご家庭も可',
    examples: 'お部屋・水回りの掃除、洗濯、作り置き料理、ゴミ出し、同居ご家族分の家事',
    bullets: ['お部屋・水回りのお掃除代行', 'お料理・作り置き・洗濯サポート', 'ゴミ捨て・同居ご家族分の家事'],
    image: '/images/services/housework.jpg',
    anchor: '/services/#housework',
  },
  {
    number: '04',
    title: '庭仕事・ちょっとした作業',
    subtitle: '草取り・雪かき・スマホ操作',
    examples: '草取り・庭掃除、雪かき、電球交換、高い所の荷物出し、スマホ操作のサポート',
    bullets: ['お庭の草取り・落ち葉掃除・雪かき', '電球交換・高い所の荷物出し', 'スマホ・パソコン操作のサポート'],
    image: '/images/services/garden.jpg',
    anchor: '/services/#housework',
  },
  {
    number: '05',
    title: '生前整理・実家の片付け',
    subtitle: '荷物整理・家具移動・引っ越し',
    examples: '荷物の仕分け・整理、家具の移動・模様替え、不用品整理、施設への引っ越し準備',
    bullets: ['生前整理・思い出の品の仕分け', '家具の移動・模様替え・不用品整理', '施設入所・引っ越し荷造り補助'],
    image: '/images/services/organizing.jpg',
    anchor: '/services/#organizing',
  },
  {
    number: '06',
    title: '見守り・話し相手',
    subtitle: '安否確認・ご家族への報告も対応',
    examples: '定期的な安否確認、お茶や散歩のお話し相手、囲碁・将棋、夜間の見守り',
    bullets: ['定期的なご自宅訪問・安否確認', 'お話し相手・お散歩・囲碁や将棋', '夜間の見守り・入院荷物の受け取り'],
    image: '/images/services/watching.jpg',
    anchor: '/services/#watching',
  },
];

export const TROUBLE_GROUPS: TroubleGroup[] = [
  {
    id: 'outing',
    number: '01',
    title: '外出の付き添い',
    subtitle: '買い物・病院・銀行・市役所など',
    description: '「一人での通院が不安」「大きな荷物を持ち帰れない」など、外出時の移動や手続きに寄り添います。',
    examples: ['病院付き添い・院内同行', 'スーパー・ドラッグストア買い物付き添い', '銀行・郵便局・市役所の手続き', 'お散歩・お墓参り'],
    image: '/images/services/shopping.jpg',
    href: '/services/#outing',
  },
  {
    id: 'housework',
    number: '02',
    title: '家事・暮らしの手伝い',
    subtitle: '同居家族ありのご家庭も利用可能',
    description: '介護保険では頼みにくい「ご家族分の家事」や、草刈り・窓拭き・電球交換・雪かきなど日常の困りごともお任せください。',
    examples: ['お掃除・窓拭き・ゴミ捨て代行', 'お料理・作り置き・買い物代行', '草取り・庭掃除・雪かき・電球交換', 'スマホ・パソコン操作のサポート'],
    image: '/images/services/housework.jpg',
    href: '/services/#housework',
  },
  {
    id: 'organizing',
    number: '03',
    title: '家の整理・生前整理・施設への引っ越し',
    subtitle: '荷物整理・不用品処理・家具移動',
    description: '「実家の片付けが進まない」「施設入所に向けた荷造りを手伝ってほしい」など、ご家族だけでは大変な整理を支援します。',
    examples: ['生前整理・実家の片付けサポート', '施設入所・退去時の引っ越し準備', '家具の移動・模様替え', '不用品整理の仕分け・搬出補助'],
    image: '/images/services/organizing.jpg',
    href: '/services/#organizing',
  },
  {
    id: 'watching',
    number: '04',
    title: '見守り・話し相手・急な用事',
    subtitle: 'ご家族向け報告（ご希望によりメール等でお知らせ）',
    description: 'ご希望に応じて、訪問後の様子をご家族へメール等でお知らせできます（追加料金なし）。急な入院荷物の受け取りや夜間の見守り、お話し相手にも対応します。',
    examples: ['定期的なご自宅の見守り・安否確認', 'お話し相手・囲碁・将棋・麻雀', '入院時の荷物受け取り・お薬受け取り', '夜間の見守り・ペットのお世話'],
    image: '/images/services/watching.jpg',
    href: '/services/#watching',
  },
];

export interface ServiceCategory {
  id: string;
  groupAnchor: 'outing' | 'housework' | 'organizing' | 'watching';
  name: string;
  items: string[];
}

export const DAILY_SERVICES: ServiceCategory[] = [
  {
    id: 'cat-outing',
    groupAnchor: 'outing',
    name: '外出付き添い',
    items: ['病院付き添い', '買い物付き添い', '散歩付き添い', '銀行・市役所付き添い', 'お墓参り付き添い'],
  },
  {
    id: 'cat-hobby',
    groupAnchor: 'watching',
    name: '娯楽相手・お話し相手',
    items: ['お話し相手', '囲碁・将棋の相手', '麻雀の相手'],
  },
  {
    id: 'cat-housework',
    groupAnchor: 'housework',
    name: '家事代行',
    items: ['お掃除代行', 'ゴミ捨て代行', '調理代行', '荷物整理の代行', '不用品処理の代行'],
  },
  {
    id: 'cat-physical',
    groupAnchor: 'organizing',
    name: '力仕事・整理',
    items: ['草取り', '除雪（雪かき）', '畑仕事', '家具の移動', '生前整理・実家の片付け', '施設への引っ越し補助'],
  },
  {
    id: 'cat-errand',
    groupAnchor: 'outing',
    name: '外出代行',
    items: ['買い物代行', '入院荷物の受け取り代行', '薬の受け取り代行'],
  },
  {
    id: 'cat-admin',
    groupAnchor: 'housework',
    name: '事務処理代行',
    items: ['お支払い代行', '資料作成代行', '診察予約代行', '申請書類作成代行'],
  },
  {
    id: 'cat-watch',
    groupAnchor: 'watching',
    name: '見守り',
    items: ['家の見守り', '家の見守り（夜間）', '入院中の見守り'],
  },
  {
    id: 'cat-digital',
    groupAnchor: 'housework',
    name: 'スマホ・パソコン関連指導',
    items: ['スマホ指導', 'パソコン指導', '初期設定代行'],
  },
  {
    id: 'cat-pet',
    groupAnchor: 'watching',
    name: 'ペットのお世話',
    items: ['犬のお世話', '犬の散歩', '猫のお世話'],
  },
  {
    id: 'cat-facility',
    groupAnchor: 'watching',
    name: '団体・施設様向け',
    items: ['介護施設のお手伝い', 'イベント運営'],
  },
];

export interface ProServiceCategory {
  name: string;
  note?: string;
  items: string[];
}

export const PRO_SERVICES: ProServiceCategory[] = [
  {
    name: 'お家周りのサポート（保険対応可）',
    items: [
      '滑り止めコーティング',
      '防犯・断熱フィルム貼り',
      '床・壁・木製家具の補修',
      '窓枠や建具の補修',
      '大理石・タイル・洗面台補修',
      '家の木材部分の漂白・洗浄',
      '水回り修理・交換・リフォーム',
      '内装リフォーム',
      '外構・エクステリアリフォーム',
      '外壁・屋根のメンテナンス',
      '庭のメンテナンス',
      '解体工事・撤去・処分',
    ],
  },
  {
    name: 'お車周りのサポート',
    items: [
      '車の買取り・引き取り',
      '書類手続き代行',
      'リースの提案',
      '希望車両の仕入れ',
      '点検・整備・仕上げ・納車',
    ],
  },
  {
    name: '美容・健康周りのサポート',
    items: [
      'ヘッドスパ（訪問可）',
      '自宅で簡単エステ',
      'お肌のお手入れ指導',
      'お肌の乾燥と乾燥からくるトラブル対策の提案',
      '体の冷え・疲れ・免疫力対策の提案',
    ],
  },
];
