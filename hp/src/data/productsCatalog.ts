export type ProductGroupKey = 'A' | 'B' | 'C' | 'D';

export interface ProductGroupMeta {
  key: ProductGroupKey;
  label: string;
  shortLabel: string;
  title: string;
  subtitle: string;
}

export interface ProductVisualItem {
  label: string;
  value: string;
}

export interface CatalogProduct {
  num: number;
  stepCode: string;
  group: ProductGroupKey;
  groupName: string;
  flowPosition: string;
  flowId: string;
  statusBadge: string;
  name: string;
  subtitle?: string;
  oneLiner: string;
  catchphrase: string;
  description: string;
  sourceSystem: string;
  practiceNote: string;
  features: string[];
  beforeText: string;
  afterText: string;
  targets: string[];
  visualKindLabel: string;
  visualCaption: string;
  visualItems: ProductVisualItem[];
  imageSrc?: string;
  imageAlt?: string;
  extraLink?: {
    label: string;
    href: string;
    external?: boolean;
  };
  secondaryNote?: string;
  trackService: string;
  isFeaturedWide?: boolean;
}

export interface FlowStage {
  step: string;
  title: string;
}

export interface FreeResourceItem {
  category: string;
  title: string;
  description: string;
  format: string;
}

export const BUSINESS_FLOW_STAGES: FlowStage[] = [
  { step: '01', title: '集客・発信' },
  { step: '02', title: '入口診断' },
  { step: '03', title: '育成・配信' },
  { step: '04', title: '商談・顧客管理' },
  { step: '05', title: '現場運営' },
  { step: '06', title: '契約・請求' },
  { step: '07', title: '月次集計' },
  { step: '08', title: '経営判断・AI承認' },
];

export const PRODUCT_GROUPS: ProductGroupMeta[] = [
  {
    key: 'A',
    label: 'グループA｜集客・営業',
    shortLabel: '集客・営業（4点）',
    title: '集客・営業の仕組み',
    subtitle: '問い合わせ獲得から診断・育成・商談化・発信ルーティンまで、取りこぼしを防ぐ前半戦の仕組み',
  },
  {
    key: 'B',
    label: 'グループB｜現場・お金',
    shortLabel: '現場・お金（2点）',
    title: '現場運営・請求・月次集計の仕組み',
    subtitle: '直営の訪問サービスで毎日使っている、予約・現場報告・請求・月次損益を1本につなぐ仕組み',
  },
  {
    key: 'C',
    label: 'グループC｜経営・AI',
    shortLabel: '経営・AI（2点）',
    title: '経営判断・AI連携の仕組み',
    subtitle: '数字を1枚で把握し、8割を仕組み・AIに任せて最後の2割を人間が承認して仕上げる仕組み',
  },
  {
    key: 'D',
    label: 'グループD｜事業まるごと',
    shortLabel: '事業まるごと（1点）',
    title: '新規事業まるごとの立ち上げ支援',
    subtitle: '部品を1つずつではなく、事業そのものの型・集客・現場システムをセットで導入したい方向け',
  },
];

export const CATALOG_PRODUCTS: CatalogProduct[] = [
  {
    num: 1,
    stepCode: '01',
    group: 'A',
    groupName: '集客・営業',
    flowPosition: '集客・育成（流れの前半）',
    flowId: 'product-1',
    statusBadge: '自社運用中',
    name: '集客導線・マーケティング自動化システム',
    oneLiner: '問い合わせを、取りこぼさない仕組みに',
    catchphrase: '問い合わせは来ている。取りこぼしているのは、その後です。',
    description:
      'LINE・メール・フォームから届く反響を1つの受信トレイに集約し、返信や予約で自動停止する段階配信で面談へつなぎます。MST自身の集客も、この仕組みで回しています。',
    sourceSystem: 'OS：LINE・メール配信（29シナリオ）、統合受信トレイ',
    practiceNote: '※うちのOSは「受信の統合」と「返信・予約での自動停止」をセットにする仕組みを採用しています',
    features: [
      '統合受信トレイ（LINE・メール・フォーム回答を1画面で管理）',
      'ステップ配信シナリオ設計（自社で29シナリオ稼働中／LINE優先・メール併用）',
      '返信・面談予約・商談化での自動停止ポリシー',
      '配信ジョブ監視・テスト送信・緊急停止スイッチ',
      'UTMパラメータ付き公式導線URLの一元管理',
    ],
    beforeText: 'LINE・メール・HPフォームが別々で返信漏れが発生。送った後の追いかけも担当者任せで止まっていた。',
    afterText: '反響が1つの受信トレイに集約され、29本の段階配信と自動停止で「商談予約まで」が仕組みで回る状態に。',
    targets: [
      '問い合わせ対応が特定スタッフに属人化している',
      '見積・資料送付後のフォローが漏れている',
      'LINEとメールの履歴がバラバラで追えない',
    ],
    visualKindLabel: '仕組みの図解（構成イメージ）',
    visualCaption: '図解：統合受信トレイと「反響 → 育成 → 面談」の連携フロー',
    visualItems: [
      { label: '反響入口', value: 'LINE · メール · HPフォーム' },
      { label: '稼働シナリオ', value: '29本（返信/予約で自動停止）' },
      { label: '管理単位', value: '統合受信トレイで一元対応' },
    ],
    trackService: 'marketing',
  },
  {
    num: 2,
    stepCode: '02',
    group: 'A',
    groupName: '集客・営業',
    flowPosition: '入口診断（集客の入口）',
    flowId: 'product-2',
    statusBadge: '自社運用中',
    name: '小さな会社の仕組み化診断＋改善プラン',
    subtitle: '診断エンジンシステム',
    oneLiner: '売り込まずに、相談が来る入口を',
    catchphrase: '売り込まなくても、相談が来る入口を。',
    description:
      '質問設計・結果表示・資料配布・予約導線を1つにつなぎ、回答データをそのまま顧客台帳と段階配信へ連携します。診断結果に基づく「最初の1箇所」の改善プラン設計まで一式で整えます。',
    sourceSystem: 'OS：診断フォーム作成・配布資料連携、HPボトルネック診断',
    practiceNote: '※うちのOSは「診断回答→即リード台帳登録→資料配布・ステップ配信接続」を1本でつなぐ仕組みを採用しています',
    features: [
      '診断フォーム作成（最大40問・条件分岐・スコア判定に対応）',
      '診断直後の簡易結果表示 ＆ 面談後の詳細レポート草案生成',
      '配布資料PDF・面談予約ページ（TimeRex等）への自動導線',
      '回答データの反響リード自動登録とステップ配信連携',
      '診断結果に基づく「最初の1箇所」改善プラン設計',
    ],
    beforeText: 'HPに人は来るが「お問い合わせ」のハードルが高く離脱。相談が来ても前提把握から始まり毎回時間がかかる。',
    afterText: '3分・5問の診断が相談の入口になり、事前に課題が整理された状態で面談に進める導線が完成。',
    targets: [
      '集客が紹介やポータルサイト頼みになっている',
      'ホームページに人が来ても問い合わせにつながらない',
      '自社のどこから仕組み化すべきか分からず迷っている',
    ],
    visualKindLabel: '仕組みの図解（構成イメージ）',
    visualCaption: '図解：当サイトで稼働中の「3分・5問ボトルネック診断」と同一の仕組み構成',
    visualItems: [
      { label: '受ける側（体験）', value: '3分・5問で自社の急所を即時判定' },
      { label: '導入する側（仕組み）', value: '最大40問・台帳・配信まで接続' },
    ],
    trackService: 'marketing',
  },
  {
    num: 3,
    stepCode: '03',
    group: 'A',
    groupName: '集客・営業',
    flowPosition: '育成・商談（見込み〜受注）',
    flowId: 'product-3',
    statusBadge: '自社運用中',
    name: '商談パイプライン・顧客台帳',
    oneLiner: '反響から受注まで、1本で見える',
    catchphrase: '「あれ、どうなった？」が消える会社に。',
    description:
      '反響・面談・提案・受注・契約までを1本のパイプラインで管理し、誰が何を抱えているかと次回アクションを画面で把握できます。営業の進捗確認に追われず、社長は判断だけに集中できます。',
    sourceSystem: 'OS：商談パイプライン、反響リード台帳、契約顧客台帳',
    practiceNote: '※うちのOSは「反響リード→商談→契約顧客」を1つの会社IDで貫き、重複登録を防ぐ仕組みを採用しています',
    features: [
      '反響リード台帳（流入経路・希望内容・優先連絡チャネル管理）',
      '商談パイプライン（日程確定→面談→見積提示→成約の一覧管理）',
      '契約顧客台帳（1社1台帳で履歴・契約・書類を一元集約）',
      '次回アクション日・期限アラートの自動抽出',
      '受信トレイ・自動配信との連動（返信・商談化で教育配信を自動停止）',
    ],
    beforeText: '営業の進捗が各自の頭の中やExcelに分散。フォロー漏れが起きても気づけず、引き継ぎもできない。',
    afterText: '1つの画面を見れば全案件の現在地と次回期限が一目瞭然。進捗確認の社内連絡そのものが不要に。',
    targets: [
      '顧客・商談管理が個人のメモやExcelに散らばっている',
      '見積を出した後のフォロー漏れを防ぎたい',
      '営業担当が変わっても引き継げる台帳を作りたい',
    ],
    visualKindLabel: '仕組みの図解（データ項目例）',
    visualCaption: '図解：商談パイプライン＆反響リード台帳のステータス管理例（社名・金額は伏せ字）',
    visualItems: [
      { label: '株式会社A社（非公開）', value: '見積提示 · 次回フォロー 3日後' },
      { label: '有限会社B社（非公開）', value: '初回面談 · 診断レポート済' },
      { label: '合同会社C社（非公開）', value: '契約中 · 書類/請求連携済' },
    ],
    trackService: 'strategy',
  },
  {
    num: 4,
    stepCode: '04',
    group: 'A',
    groupName: '集客・営業',
    flowPosition: '発信・認知（集客の土台）',
    flowId: 'product-4',
    statusBadge: '自社運用中',
    name: 'SNS・コンテンツ制作の仕組み',
    oneLiner: '発信を、思いつきから仕組みへ',
    catchphrase: '発信を、思いつきから仕組みへ。',
    description:
      '1つのテーマから長尺動画・縦動画・短文SNS・ブログへ展開する、自社の制作ルーティンそのものです。ネタ出しから台本・予約運用までを型にし、担当が変わっても発信が止まらない体制をつくります。',
    sourceSystem: '自社配信ルーティン（1テーマ → 4形態展開）',
    practiceNote: '※うちのOSは「1つの現場実務ネタを4形態に分解して自社メディアとSNSへつなぐ型」を採用しています',
    features: [
      '現場の悩みから切り出すテーマ・タイトル決定の型',
      '1テーマを「長尺動画・縦動画・短文SNS・解説ブログ」の4形態へ展開する手順',
      '投稿カレンダー・予約運用と下書き管理の仕組み',
      'アクセスや反応を見て記事・導線を改善する振り返りの型',
    ],
    beforeText: '「今日なに投稿しよう」と思いつきで制作し、忙しい週は更新が停止。ブログとSNSが別物で労力だけ増えていた。',
    afterText: '1本の企画から4形態へ順番に展開する型で回すため、担当者に依存せず安定して発信とサイト流入が積み上がる。',
    targets: [
      'SNSやブログの発信が忙しさでいつも止まってしまう',
      '担当者任せになっており、発信の品質と頻度が安定しない',
      '何を発信すれば問い合わせにつながるか分からない',
    ],
    visualKindLabel: '仕組みの図解（4形態展開フロー）',
    visualCaption: '図解：「勝手に回る会社ラボ」YouTube・Instagram・自社メディア連動の4形態展開図',
    visualItems: [
      { label: '① 長尺解説', value: 'YouTube「勝手に回る会社ラボ」' },
      { label: '② 縦型ショート', value: 'Instagram リール・ショート動画' },
      { label: '③ 短文・図解', value: 'SNSフィード投稿・要点共有' },
      { label: '④ 記事・導線', value: '自社メディア記事 → 3分診断' },
    ],
    trackService: 'marketing',
  },
  {
    num: 5,
    stepCode: '05',
    group: 'B',
    groupName: '現場・お金',
    flowPosition: '現場運営（日々の稼働）',
    flowId: 'product-5',
    statusBadge: '直営「アシスタ大垣」で稼働中',
    name: '予約・案件管理の仕組み一式',
    subtitle: '訪問・生活支援サービス運営システム',
    oneLiner: '予約から報告まで、現場の事務を1つに',
    catchphrase: '予約・訪問・報告。現場の事務を、1つの仕組みに。',
    description:
      '直営の介護保険外サービス「アシスタ大垣」で毎日使っている運営システムで、予約受付・カルテ共有・完了報告・関係先連絡までを1つに整理します。訪問系だけでなく清掃・保守・出張サービス業にもそのまま転用でき、現場が増えても事務は増えません。',
    sourceSystem: 'アシスタ大垣：予約・案件ステータス・スタッフ報告',
    practiceNote: '※うちの仕組みは「電話・紙の伝言をなくし、現場スタッフの報告がそのまま顧客記録になる設計」を採用しています',
    features: [
      '予約受付〜案件ステータス（予定・対応中・完了）の一元管理',
      '担当スタッフへの事前カルテ共有とスマホからの完了報告',
      'ご家族・ケアマネジャー等の関係先への定型報告フロー',
      '訪問介護保険外・清掃・設備保守・出張サービス業への業種転用設計',
    ],
    beforeText: '予約は電話と紙台帳、スタッフへの指示はLINE口頭、訪問報告も紙で事務所に戻ってから確認していた。',
    afterText: '予約からスタッフカルテ連携・完了報告・関係先連絡まで1本でつながり、件数が増えても事務負担が増えない体制に。',
    targets: [
      '訪問・生活支援・清掃・保守など現場スタッフを回す事業',
      'スタッフへの予定共有と完了報告が電話や紙で煩雑になっている',
      'お客様や関係先への報告作業が特定スタッフの負担になっている',
    ],
    visualKindLabel: '仕組みの図解（現場連携フロー）',
    visualCaption: '図解：直営事業で使っている予約・スタッフ報告・関係先連携の業務フロー',
    visualItems: [
      { label: '予約受付', value: '日時・サービス内容・担当割当' },
      { label: '現場実施', value: 'カルテ確認 → スマホで作業報告' },
      { label: '完了連携', value: '家族/関係先報告 ＋ 請求データ化' },
    ],
    trackService: 'system',
  },
  {
    num: 6,
    stepCode: '06',
    group: 'B',
    groupName: '現場・お金',
    flowPosition: '請求・月次集計（お金の出口）',
    flowId: 'product-6',
    statusBadge: '自社運用中',
    name: '請求・月次集計 自動化システム',
    oneLiner: '働いたのに、請求してないお金をなくす',
    catchphrase: '働いたのに、請求してないお金をなくす。',
    description:
      '案件・作業実績から請求書とスタッフ報酬明細を自動計算し、売上・給与・利益・平均単価まで月次で自動集計します。月末の請求漏れチェックと集計作業そのものをなくすため、自社でも毎月この仕組みで回しています。',
    sourceSystem: 'アシスタ大垣／OS：請求・報酬明細・月次自動集計',
    practiceNote: '※うちの仕組みは「現場の完了実績から請求書・報酬明細・月次利益を同じ元データで計算する設計」を採用しています',
    features: [
      '実績データからの請求書・領収書の自動作成',
      'スタッフ別の稼働時間・件数に応じた報酬明細の自動計算',
      '月次自動集計（売上・給与原価・粗利・訪問回数・平均単価）',
      '入金予定・未入金・請求健全性の見える化',
    ],
    beforeText: '月末に予定表と報告書を突き合わせて請求書を手打ちし、さらに別ファイルでスタッフ給与と利益を再計算していた。',
    afterText: '商品5の現場実績がそのまま請求書・報酬明細・月次粗利へ連動。請求漏れと月末の集計残業がゼロに近づく。',
    targets: [
      '請求漏れや単価・時間の集計ミスがたまに起きている',
      '月末の請求・給与計算が特定の事務担当者1人に集中している',
      '月が終わって数週間経たないと、その月の利益が分からない',
    ],
    visualKindLabel: '仕組みの図解（集計項目イメージ）',
    visualCaption: '図解：完了実績ベースで連動する請求・報酬・月次集計の項目構成（数値は伏せ字）',
    visualItems: [
      { label: '月次売上（サンプル）', value: '¥X,XXX,XXX（自動集計）' },
      { label: '報酬・原価', value: 'スタッフ明細と自動突合' },
      { label: '粗利・平均単価', value: '完了実績ベースで日次更新' },
    ],
    trackService: 'system',
  },
  {
    num: 7,
    stepCode: '07',
    group: 'C',
    groupName: '経営・AI',
    flowPosition: '経営管理（毎朝の確認）',
    flowId: 'product-7',
    statusBadge: '自社運用中',
    name: '経営ダッシュボード',
    oneLiner: '朝、数字と進捗を見るだけに',
    catchphrase: '朝、数字と進捗を見るだけに。',
    description:
      '売上・商談・未対応・請求の状態を1枚の画面に集約し、毎朝の確認と判断だけで経営が回る状態をつくります。「報告を聞きに行く会社」から「画面を見れば分かる会社」へ切り替える中核です。',
    sourceSystem: 'OS：経営ダッシュボード（確定売上・商談・タスク・請求）',
    practiceNote: '※うちのOSは「見に行くべき今日の最優先アクションと、月次の数字を同じトップ画面に置く仕組み」を採用しています',
    features: [
      '月次の確定売上・粗利・進行中商談金額のリアルタイム推移',
      '本日の面談・反響即応・商談フォロー・期限タスクの自動集約',
      'メール・LINE・フォームの未対応アラート統合表示',
      '請求書・入金の期日超過チェックによる健全性モニタリング',
    ],
    beforeText: '売上見込みは営業に聞き、入金状況は経理に聞き、問い合わせ漏れはメールを探して確認していた。',
    afterText: '毎朝ダッシュボードを開くだけで、今日やるべき最優先対応と今月の売上・請求状況が1枚で把握できる。',
    targets: [
      '今月の着地売上や粗利が月末まで掴めない',
      '各担当への状況確認に時間を取られ、判断が遅れる',
      '管理表やツールがあちこちに散らばっている',
    ],
    visualKindLabel: '実画面スクリーンショット（ダミーデータ表示）',
    visualCaption: '実画面：自社で運用している「MST経営OS 経営ダッシュボード」のスクリーンショット（社名・数値はダミー）',
    visualItems: [
      { label: '本日の優先アクション', value: '面談・反響即応・タスク集約' },
      { label: '業績・商談KPI', value: '確定売上・進行商談・成約率' },
    ],
    imageSrc: '/images/dashboard_sample.png',
    imageAlt: 'MST AI経営OS 経営ダッシュボード実画面（サンプル・ダミーデータ表示）',
    trackService: 'strategy',
  },
  {
    num: 8,
    stepCode: '08',
    group: 'C',
    groupName: '経営・AI',
    flowPosition: 'AI・承認（8割仕組み×2割人間）',
    flowId: 'product-8',
    statusBadge: '自社運用中',
    name: 'AI連携システム（AI経営室）',
    oneLiner: '8割を仕組み・AI、2割を人間が仕上げる',
    catchphrase: '「AIに全部任せる」は、現段階では無理です。だから、任せ方を設計します。',
    description:
      '役割別の専門AIと承認フロー（下書き→人の承認→実行）を組み合わせ、準備の8割をAI・仕組みが担い、最終判断の2割を人間が仕上げます。社外送信や金額確定の前に必ず人の承認を挟む安全な運用です。',
    sourceSystem: 'OS：AI社長室・専門AI役割、承認キュー',
    practiceNote: '※うちのOSは「AIは必ず下書き・提案まで。社外送信や金額確定は人が承認してから実行する安全設計」を採用しています',
    features: [
      '役割別専門AI（営業参謀・経理・法務・マーケティング・記事編集等）',
      '自社の公式プロフィール・商品・ナレッジを参照するAI対話',
      '「下書き生成 → 承認キュー → 人の承認後に実行」の安全フロー',
      '自動処理を即座に止められる目的別緊急停止（キルスイッチ）',
    ],
    beforeText: 'AIツールを導入したものの、誰がどう使うか決まらず放置。あるいは自動送信の誤爆が怖くて実務に使えない。',
    afterText: '下調べ・要約・下書きの8割をAIと仕組みが担い、最終判断と送信の2割を人が承認して仕上げる安全な体制が定着。',
    targets: [
      'AIを業務に入れたいが、何から安全に任せればいいか分からない',
      'チャットAIを契約しただけで現場の実務に定着していない',
      '誤送信や誤判断を防ぎながら、準備・作成時間を減らしたい',
    ],
    visualKindLabel: '仕組みの図解（AI承認フロー）',
    visualCaption: '図解：「下書き（8割）→ 人の承認 → 実行（2割）」の段階承認モデル',
    visualItems: [
      { label: 'Step 1（AI・仕組み：8割）', value: '社内ナレッジ参照 → 下書き作成' },
      { label: 'Step 2（人の承認：2割）', value: '内容確認・修正 → 承認して確定' },
      { label: 'Step 3（安全装置）', value: '承認後のみ実行 ／ 緊急停止あり' },
    ],
    trackService: 'it-dx',
  },
  {
    num: 9,
    stepCode: '09',
    group: 'D',
    groupName: '事業まるごと',
    flowPosition: '事業立上げ（パッケージ導入）',
    flowId: 'product-9',
    statusBadge: '自社運用中・直営実績あり',
    name: '介護保険外サービス開業パッケージ',
    oneLiner: '新しい事業を、ゼロから作らない',
    catchphrase: '新しい事業を、ゼロから作らない。',
    description:
      '直営の介護保険外サービス「アシスタ大垣」で培った事業設計・集客基盤・業務システム・全10回の伴走支援をまとめて導入する開業パッケージです。資格や許認可に縛られない第2の収益の柱を、初期リスクを抑えて立ち上げられます。',
    sourceSystem: '直営基盤パッケージ（開業資金目安：約100万〜150万円）',
    practiceNote: '※うちの会社は「仕組みは1つずつが基本。ただ新規事業として丸ごと立ち上げたい場合だけパッケージ化」を採用しています',
    features: [
      '柱① 事業設計：地域需要に合う自費メニュー・価格帯・収益モデル設計',
      '柱② 集客基盤：Web導線・公式LINE・チラシ等、紹介頼みにしない集客の型',
      '柱③ 業務システム：上記⑤予約・案件管理 ＋ ⑥請求・月次集計の仕組み一式',
      '柱④ 伴走支援：立ち上げから初年度運用まで全10回の実践サポート',
    ],
    beforeText: '介護保険外の新規事業に興味はあるが、メニュー・規約・集客・現場管理をゼロから作ると時間も初期投資も膨らむ。',
    afterText: '直営「アシスタ大垣」で回っている事業モデル・運営規約・集客・システムを丸ごと使い、開業資金約100万〜150万円目安で立ち上げへ。',
    targets: [
      '介護・福祉事業の「第2の収益の柱」として保険外サービスを始めたい',
      '清掃・生活支援・地域密着ビジネスの新規事業を立ち上げたい',
      '1つずつの部品ではなく、事業として回る型をまとめて導入したい',
    ],
    visualKindLabel: '仕組みの図解（4本柱構成）',
    visualCaption: '図解：直営「アシスタ大垣」実践モデルに基づく4本柱パッケージ構成',
    visualItems: [
      { label: '01 事業設計', value: '自費メニュー・単価・規約・マニュアル' },
      { label: '02 集客基盤', value: '地域SEO・HP・LINE仕組み化導線' },
      { label: '03 業務システム', value: '予約・カルテ・報告・請求・月次集計' },
      { label: '04 全10回伴走', value: '開業準備〜初受注〜定着まで個別支援' },
    ],
    extraLink: {
      label: '開業パッケージ専用ページ（business.mstcorp.info）を見る',
      href: 'https://business.mstcorp.info/',
      external: true,
    },
    secondaryNote: '※ 開業資金目安：約100万〜150万円（導入範囲・費用詳細は個別相談にてご案内します）',
    trackService: 'care-package',
    isFeaturedWide: true,
  },
];

export const FREE_DISTRIBUTION_RESOURCES: FreeResourceItem[] = [
  {
    category: 'チェックリスト',
    title: '中小企業向け 業務棚卸し・属人化解消チェックリスト',
    description:
      '社内のどの業務が誰に依存しているかを1枚で整理し、標準化・仕組み化の優先順位を判定するための実務チェックシートです。',
    format: '資料請求・LINEでご案内',
  },
  {
    category: '採算管理シート',
    title: '案件別 採算・粗利管理スプレッドシート',
    description:
      '工数と直接原価を入力するだけで、案件別・取引先別の限界利益と粗利率を見える化する管理シートの考え方と型をまとめています。',
    format: '資料請求・個別相談でご案内',
  },
  {
    category: 'AI活用実務集',
    title: '生成AI 実務導入プロンプト集（8割下書き・2割人間仕上げ）',
    description:
      '議事録要約、一次返信の下書き、社内マニュアル化など、中小企業の現場で無理なく使える実務プロンプトの型を収録しています。',
    format: '資料請求・LINEでご案内',
  },
];
