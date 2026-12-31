// §57 أنواع عميل التخزين الخاص — مولّدة من بيانات المخطط في models.ts
// ومراجعة؛ لا اعتماد على عميل خارجي. تغيير نموذج = تحديث models.ts
// وإعادة توليد هذا الملف معه.

export type StoreArgs = Record<string, unknown>

// الصف مع علاقات include عند طلبها: الحقول المعروفة typed،
// والعلاقات المضمّنة تمر عبر فهرس مفتوح كما يرجعها المحرك.
export type StoreRow<T> = T & { [key: string]: any }

export interface ModelDelegate<T> {
  findUnique(args: StoreArgs): Promise<StoreRow<T> | null>
  findFirst(args?: StoreArgs): Promise<StoreRow<T> | null>
  findMany(args?: StoreArgs): Promise<StoreRow<T>[]>
  create(args: StoreArgs): Promise<StoreRow<T>>
  createMany(args: StoreArgs): Promise<{ count: number }>
  update(args: StoreArgs): Promise<StoreRow<T>>
  updateMany(args: StoreArgs): Promise<{ count: number }>
  upsert(args: StoreArgs): Promise<StoreRow<T>>
  delete(args: StoreArgs): Promise<StoreRow<T>>
  deleteMany(args?: StoreArgs): Promise<{ count: number }>
  count(args?: StoreArgs): Promise<number>
  aggregate(args?: StoreArgs): Promise<Record<string, Record<string, any>>>
  groupBy(args: StoreArgs): Promise<Record<string, any>[]>
}

export interface User {
  id: string
  email: string
  name: string | null
  createdAt: Date
  updatedAt: Date
}

export interface Post {
  id: string
  title: string
  content: string | null
  published: boolean
  authorId: string
  createdAt: Date
  updatedAt: Date
}

export interface NexusNotification {
  id: string
  appId: string
  appName: string
  title: string
  body: string
  deviceId: string
  actionable: boolean
  status: string
  replyText: string | null
  createdAt: Date
}

export interface NexusFilter {
  id: string
  hiddenApps: string
  grouping: boolean
  quietUntil: Date | null
  soundEnabled: boolean
}

export interface NexusConversation {
  id: string
  address: string
  contactName: string | null
  unread: number
  updatedAt: Date
}

export interface NexusMessage {
  id: string
  conversationId: string
  body: string
  direction: string
  status: string
  createdAt: Date
}

export interface NexusContact {
  id: string
  name: string
  phone: string
  email: string | null
  favorite: boolean
}

export interface NexusCallLog {
  id: string
  number: string
  contactName: string | null
  direction: string
  startedAt: Date
  durationSec: number
}

export interface NexusPhone {
  id: string
  dnd: boolean
  dndSource: string | null
  updatedAt: Date
}

export interface ProdClip {
  id: string
  deviceId: string
  deviceName: string
  kind: string
  content: string
  fileName: string | null
  filePath: string | null
  size: number
  mode: string
  received: boolean
  pinned: boolean
  sensitive: string | null
  expiresAt: Date | null
  createdAt: Date
}

export interface SyncPair {
  id: string
  deviceA: string
  folderA: string
  deviceB: string
  folderB: string
  active: boolean
  autoSync: boolean
  lastSyncAt: Date | null
  lastCount: number
  lastBytes: number
  running: boolean
  progress: number
  createdAt: Date
}

export interface SyncEvent {
  id: string
  pairId: string
  relPath: string
  action: string
  bytes: number
  at: Date
}

export interface HandoffItem {
  id: string
  deviceId: string
  deviceName: string
  kind: string
  title: string
  url: string
  position: number
  status: string
  openedOn: string | null
  openedAt: Date | null
  createdAt: Date
}

export interface NetProfile {
  id: string
  name: string
  icon: string
  networkName: string
  photoSync: boolean
  notifs: boolean
  clipboard: boolean
  folderSync: boolean
  builtin: boolean
  createdAt: Date
}

export interface ProdState {
  id: string
  network: string
  activeProfileId: string | null
  clipMode: string
  clipBinary: boolean
  photoSync: boolean
  photoTarget: string
  photoLastAt: Date
  notifsPaused: boolean
  seedVer: number
  updatedAt: Date
}

export interface ProdBackup {
  id: string
  label: string
  sizeBytes: number
  devicesCount: number
  profilesCount: number
  pairsCount: number
  dataJson: string
  createdAt: Date
}

export interface ProdOpLog {
  seq: number
  opId: string
  kind: string
  deviceId: string
  payload: string
  at: Date
}

export interface PairMetric {
  id: number
  deviceId: string
  deviceName: string
  reregister: boolean
  qrToPairMs: number
  pairToFirstValueMs: number | null
  totalMs: number | null
  firstValueKind: string | null
  pass: boolean | null
  at: Date
}

export interface AuditEvent {
  id: string
  at: Date
  actor: string
  deviceId: string | null
  action: string
  detail: string
  severity: string
  stealth: boolean
}

export interface PermRule {
  id: string
  feature: string
  deviceId: string
  enabled: boolean
  updatedAt: Date
}

export interface SecState {
  id: string
  stealthMode: boolean
  autoLockSec: number
  blocked: string
  rotations: number
  framesSent: number
  bytesOnWire: number
  seedVer: number
  updatedAt: Date
}

export interface DesktopSetting {
  key: string
  value: string
  updatedAt: Date
}

export interface NexusHealthSample {
  id: string
  deviceId: string
  battery: number
  rttMs: number
  online: boolean
  storagePct: number
  createdAt: Date
}

export interface NexusHealthEvent {
  id: string
  deviceId: string
  deviceName: string
  type: string
  level: string
  message: string
  createdAt: Date
}

export interface NexusAutomationRule {
  id: string
  name: string
  enabled: boolean
  payload: string
  createdAt: Date
  updatedAt: Date
}

export interface NexusAutomationFire {
  id: string
  ruleId: string
  ruleName: string
  at: Date
  ok: boolean
  detail: string
  manual: boolean
  seenAt: Date | null
}

export interface StoreClient {
  user: ModelDelegate<User>
  post: ModelDelegate<Post>
  nexusNotification: ModelDelegate<NexusNotification>
  nexusFilter: ModelDelegate<NexusFilter>
  nexusConversation: ModelDelegate<NexusConversation>
  nexusMessage: ModelDelegate<NexusMessage>
  nexusContact: ModelDelegate<NexusContact>
  nexusCallLog: ModelDelegate<NexusCallLog>
  nexusPhone: ModelDelegate<NexusPhone>
  prodClip: ModelDelegate<ProdClip>
  syncPair: ModelDelegate<SyncPair>
  syncEvent: ModelDelegate<SyncEvent>
  handoffItem: ModelDelegate<HandoffItem>
  netProfile: ModelDelegate<NetProfile>
  prodState: ModelDelegate<ProdState>
  prodBackup: ModelDelegate<ProdBackup>
  prodOpLog: ModelDelegate<ProdOpLog>
  pairMetric: ModelDelegate<PairMetric>
  auditEvent: ModelDelegate<AuditEvent>
  permRule: ModelDelegate<PermRule>
  secState: ModelDelegate<SecState>
  desktopSetting: ModelDelegate<DesktopSetting>
  nexusHealthSample: ModelDelegate<NexusHealthSample>
  nexusHealthEvent: ModelDelegate<NexusHealthEvent>
  nexusAutomationRule: ModelDelegate<NexusAutomationRule>
  nexusAutomationFire: ModelDelegate<NexusAutomationFire>
  $executeRawUnsafe(sql: string, ...params: unknown[]): Promise<number>
  $queryRawUnsafe<T = Record<string, unknown>[]>(sql: string, ...params: unknown[]): Promise<T>
  $transaction<T>(arg: ((client: StoreClient) => Promise<T> | T) | Promise<unknown>[]): Promise<T>
  $disconnect(): Promise<void>
}
