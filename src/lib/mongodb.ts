import { setServers } from "node:dns";
import { MongoClient, type Db } from "mongodb";

const globalForMongo = globalThis as typeof globalThis & {
  _mongoClientPromise?: Promise<MongoClient>;
};

// mongodb+srv 주소는 SRV 조회가 필요한데, PC의 DNS 설정 때문에 Node에서만
// 조회가 거부되는 경우가 있다. 그때만 .env.local로 DNS 서버를 지정한다.
// (예: MONGODB_DNS_SERVERS=8.8.8.8,1.1.1.1) 지정했으면 true를 돌려준다.
function applyDnsServers(): boolean {
  const servers = process.env.MONGODB_DNS_SERVERS?.split(",")
    .map((server) => server.trim())
    .filter(Boolean);
  if (!servers?.length) return false;

  setServers(servers);
  return true;
}

async function connect(uri: string): Promise<MongoClient> {
  const dnsOverridden = applyDnsServers();

  try {
    return await new MongoClient(uri).connect();
  } catch (error) {
    // 개발 서버를 켠 직후 첫 연결에서 SRV 조회가 한 번 거부되는 경우가 있다.
    // DNS 서버를 지정해 둔 환경에서 SRV 조회가 실패했을 때만 한 번 더 시도한다.
    const syscall = (error as { syscall?: string } | null)?.syscall;
    if (!dnsOverridden || syscall !== "querySrv") throw error;

    console.warn("SRV 조회가 한 번 실패해 DB 연결을 다시 시도합니다.");
    applyDnsServers();
    return await new MongoClient(uri).connect();
  }
}

// MONGODB_URI가 없으면 null을 돌려준다. (DB 없이도 화면은 동작해야 한다)
export async function getDb(): Promise<Db | null> {
  const uri = process.env.MONGODB_URI;
  if (!uri) return null;

  // 개발 모드의 핫 리로드와 서버리스 재호출에서 연결을 재사용한다.
  if (!globalForMongo._mongoClientPromise) {
    const promise = connect(uri);
    // 연결에 실패하면 다음 요청에서 다시 시도할 수 있게 비운다.
    promise.catch(() => {
      if (globalForMongo._mongoClientPromise === promise) {
        globalForMongo._mongoClientPromise = undefined;
      }
    });
    globalForMongo._mongoClientPromise = promise;
  }

  const client = await globalForMongo._mongoClientPromise;
  return client.db(process.env.MONGODB_DB ?? "linktarae");
}
