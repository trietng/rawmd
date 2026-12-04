import { compileSearchRegex, scanTextMatches, type RawLineMatch } from "./search-matcher";

export interface WorkerSearchFileInput {
  mountId: string;
  mountLabel: string;
  path: string;
  name: string;
  content: string;
}

export interface WorkerSearchRequest {
  id: number;
  query: string;
  regex: boolean;
  caseSensitive: boolean;
  limit: number;
  files: WorkerSearchFileInput[];
}

export interface WorkerSearchHit extends RawLineMatch {
  mountId: string;
  mountLabel: string;
  path: string;
  name: string;
}

export interface WorkerSearchResponse {
  id: number;
  hits: WorkerSearchHit[];
  error?: string;
}

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<WorkerSearchRequest>) => void) | null;
  postMessage: (msg: WorkerSearchResponse) => void;
};

workerScope.onmessage = (ev: MessageEvent<WorkerSearchRequest>) => {
  const { id, query, regex, caseSensitive, limit, files } = ev.data;
  const { matcher, error } = compileSearchRegex(query, { regex, caseSensitive });
  if (error || !matcher) {
    workerScope.postMessage({ id, hits: [], error });
    return;
  }

  const hits: WorkerSearchHit[] = [];
  for (const file of files) {
    const remaining = limit - hits.length;
    if (remaining <= 0) break;
    const matches = scanTextMatches(file.content, matcher, remaining);
    for (const m of matches) {
      hits.push({
        mountId: file.mountId,
        mountLabel: file.mountLabel,
        path: file.path,
        name: file.name,
        ...m,
      });
    }
  }

  workerScope.postMessage({ id, hits });
};
