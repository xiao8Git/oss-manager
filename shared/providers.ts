import type { Provider, ProviderKind, ConnectionInput } from './model'
interface Spec {
  name: string
  product: string
  scheme: string
  regions: string[]
  endpoint: (region: string) => string
  path?: boolean
  v1?: boolean
  hint?: string
  key?: string
  secret?: string
}
export const providers: Record<ProviderKind, Spec> = {
  local: {
    name: '本地示例', product: 'LOCAL', scheme: 'local', regions: ['本机'], endpoint: () => ''
  },
  aliyun: {
    name: '阿里云', product: 'OSS', scheme: 'oss', key: 'AccessKey ID', secret: 'AccessKey Secret',
    regions: ['cn-hangzhou', 'cn-shanghai', 'cn-beijing', 'cn-shenzhen', 'cn-guangzhou', 'cn-qingdao', 'cn-zhangjiakou', 'cn-chengdu', 'cn-hongkong', 'ap-southeast-1', 'us-west-1'],
    endpoint: r => 'https://oss-' + r.replace(/^oss-/, '') + '.aliyuncs.com',
    hint: '可指定存储桶。使用自定义域名时，请在高级选项中开启 CNAME。'
  },
  tencent: {
    name: '腾讯云', product: 'COS', scheme: 'cos', key: 'SecretId', secret: 'SecretKey',
    regions: ['ap-guangzhou', 'ap-shanghai', 'ap-beijing', 'ap-nanjing', 'ap-chengdu', 'ap-chongqing', 'ap-hongkong', 'ap-singapore', 'na-siliconvalley'],
    endpoint: r => 'https://cos.' + r + '.myqcloud.com',
    hint: '存储桶名称需包含 APPID，例如 example-1250000000。'
  },
  huawei: {
    name: '华为云', product: 'OBS', scheme: 'obs', key: 'Access Key ID (AK)', secret: 'Secret Access Key (SK)',
    regions: ['cn-north-4', 'cn-north-1', 'cn-east-3', 'cn-east-2', 'cn-south-1', 'cn-southwest-2', 'ap-southeast-1', 'ap-southeast-3'],
    endpoint: r => 'https://obs.' + r + '.myhuaweicloud.com'
  },
  jdcloud: {
    name: '京东云', product: 'OSS', scheme: 's3', v1: true,
    regions: ['cn-north-1', 'cn-east-2', 'cn-south-1', 'cn-east-1'],
    endpoint: r => 'https://s3.' + r + '.jdcloud-oss.com',
    hint: '请使用京东云控制台中的 S3 兼容域名。'
  },
  ctyun: {
    name: '天翼云', product: 'OOS', scheme: 's3', v1: true,
    regions: ['cn', 'cn2', 'hazz', 'lnsy', 'sccd', 'xjwlmq', 'gslz', 'sdqd', 'gzgy', 'hbwh', 'ahwh', 'gdsz', 'jssz', 'sh2',
      'nm1', 'hz1', 'tj6', 'sh7', 'cnhk-hqnet', 'cnhk-nqnet'],
    endpoint: r => 'https://oos-' + r + '.ctyunapi.cn',
    hint: '支持 S3 V4 签名的资源池。请核对控制台中的 Endpoint 和地域代码。'
  },
  aws: {
    name: 'AWS', product: 'S3', scheme: 's3',
    regions: ['us-east-1', 'us-east-2', 'us-west-1', 'us-west-2', 'ap-southeast-1', 'ap-northeast-1', 'eu-west-1', 'eu-central-1', 'cn-north-1', 'cn-northwest-1'],
    endpoint: r => 'https://s3.' + r + '.amazonaws.com' + (r.startsWith('cn-') ? '.cn' : '')
  },
  minio: {
    name: 'MinIO', product: 'S3', scheme: 's3', regions: ['us-east-1'], path: true,
    endpoint: () => 'http://127.0.0.1:9000',
    hint: '请填写 MinIO 的 S3 API 地址，通常是 9000 端口。'
  },
  s3: {
    name: '其他兼容', product: 'S3', scheme: 's3', regions: ['us-east-1', 'auto'], path: true,
    endpoint: () => '',
    hint: '适用于 Ceph、Cloudflare R2 等兼容 S3 V4 的存储服务。'
  }
}
export function draft(provider: Provider): ConnectionInput {
  const spec = providers[provider]
  return {
    name: '', provider, region: spec.regions[0], bucket: '', prefix: '',
    endpoint: '', pathStyle: !!spec.path, listV1: !!spec.v1, cname: false,
    accessKey: '', secretKey: '', token: '', readOnly: false, remembered: false
  }
}
export const isS3 = (provider: ProviderKind) => providers[provider].scheme === 's3'
