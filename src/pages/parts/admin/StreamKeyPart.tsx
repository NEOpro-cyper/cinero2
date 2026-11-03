import { useEffect, useState } from "react";
import { useAsyncFn } from "react-use";

import { Button } from "@/components/buttons/Button";
import { Icon, Icons } from "@/components/Icon";
import { Box } from "@/components/layout/Box";
import { Divider } from "@/components/utils/Divider";
import { Heading2 } from "@/components/utils/Text";
import { getDeployedKeyFingerprint } from "@/utils/wasmCrypto";

interface StreamKeyStatus {
  version: number;
  enabled: boolean;
  fingerprint: string | null;
  keySource: string | null;
  adminKeyProtected: boolean;
}

interface RotateResponse {
  version: number;
  key: string;
  fingerprint: string;
  note: string;
  error?: string;
}

const ADMIN_KEY_STORAGE = "cine-admin-key";

/**
 * Admin panel card for the scraper-response encryption (cinekey).
 * Rotate the ChaCha20 key with one click — the server switches to the
 * new key immediately; rebuild + redeploy the app so browsers ship a
 * wasm module carrying the matching key.
 */
export function StreamKeyPart() {
  const [status, setStatus] = useState<StreamKeyStatus | null>(null);
  const [statusError, setStatusError] = useState<string>("");
  const [newKey, setNewKey] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const [buildMatch, setBuildMatch] = useState<null | "checking" | "match" | "mismatch">(null);
  const [adminKey, setAdminKey] = useState<string>(
    () => localStorage.getItem(ADMIN_KEY_STORAGE) ?? "",
  );

  useEffect(() => {
    fetch("/api/admin/stream-key")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data: StreamKeyStatus) => setStatus(data))
      .catch((err) => setStatusError(err?.message ?? String(err)));
  }, []);

  const [rotateState, rotate] = useAsyncFn(async () => {
    setNewKey("");
    setBuildMatch(null);
    localStorage.setItem(ADMIN_KEY_STORAGE, adminKey);
    try {
      const res = await fetch("/api/admin/rotate-stream-key", {
        method: "POST",
        headers: adminKey ? { "x-admin-key": adminKey } : undefined,
      });
      const data: RotateResponse = await res.json();
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setNewKey(data.key);
      // refresh status (fingerprint changed)
      fetch("/api/admin/stream-key")
        .then((r) => r.json())
        .then((d: StreamKeyStatus) => setStatus(d));
      return data;
    } catch (err: any) {
      throw new Error(err?.message ?? String(err));
    }
  }, [adminKey]);

  const [checkState, checkBuild] = useAsyncFn(async () => {
    setBuildMatch("checking");
    const deployedFp = await getDeployedKeyFingerprint();
    if (!deployedFp || !status?.fingerprint) {
      setBuildMatch("mismatch");
      return;
    }
    setBuildMatch(deployedFp === status.fingerprint ? "match" : "mismatch");
  }, [status]);

  const copyKey = async () => {
    try {
      await navigator.clipboard.writeText(newKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <>
      <Heading2 className="mb-8 mt-12">Stream key · scraper encryption</Heading2>
      <Box>
        <p className="mb-3 text-type-secondary">
          Responses from the scraper servers (<code>/api/ext/*</code>) are encrypted
          with ChaCha20 inside WebAssembly. In the network tab they show up as
          unreadable binary — only the app itself can decrypt them.
        </p>

        {statusError ? (
          <p className="flex items-center gap-1 text-white font-bold mb-3">
            <Icon icon={Icons.CIRCLE_EXCLAMATION} className="text-video-scraping-error mr-2" />
            Could not reach the key status endpoint ({statusError}). Is the app served
            by <code>server.js</code>?
          </p>
        ) : status ? (
          <>
            <p>
              <span className="inline-block w-36 text-white font-medium">Encryption:</span>
              {status.enabled ? "Enabled (ChaCha20 / WASM)" : "Disabled"}
            </p>
            <p>
              <span className="inline-block w-36 text-white font-medium">Active key:</span>
              <code>{status.fingerprint ?? "—"}</code>
              <span className="text-type-secondary"> ({status.keySource ?? "?"})</span>
            </p>
            {status.adminKeyProtected ? (
              <div className="mt-3">
                <p className="text-white font-medium mb-1">Admin key</p>
                <input
                  type="password"
                  value={adminKey}
                  onChange={(e) => setAdminKey(e.target.value)}
                  placeholder="ADMIN_KEY set on the server"
                  className="bg-settings-input-background bg-opacity-50 px-3 py-2 rounded-lg w-full text-white placeholder:text-type-secondary"
                />
              </div>
            ) : (
              <p className="mt-3 text-type-secondary text-sm">
                ⚠ Rotation is currently open to anyone. Set the{" "}
                <code>ADMIN_KEY</code> environment variable on the server to lock
                this endpoint.
              </p>
            )}
            <Divider />
            {buildMatch === "match" ? (
              <p className="flex items-center text-md mb-3">
                <Icon icon={Icons.CIRCLE_CHECK} className="text-video-scraping-success mr-2" />
                Build matches the server key — decryption works
              </p>
            ) : buildMatch === "mismatch" ? (
              <p className="flex items-center text-md mb-3">
                <Icon icon={Icons.CIRCLE_EXCLAMATION} className="text-video-scraping-error mr-2" />
                Build does NOT match — rebuild + redeploy the frontend
              </p>
            ) : null}
            {newKey ? (
              <div className="mb-3">
                <p className="text-white font-bold mb-1">New key (store it safely):</p>
                <div className="flex gap-2 items-center">
                  <code className="bg-settings-input-background bg-opacity-50 px-3 py-2 rounded-lg text-xs break-all flex-1">
                    {newKey}
                  </code>
                  <Button theme="secondary" onClick={copyKey}>
                    {copied ? "Copied!" : "Copy"}
                  </Button>
                </div>
                <p className="mt-2 text-type-secondary text-sm">
                  The server already uses this key. Now rebuild + redeploy the app
                  (<code>pnpm run build</code> + restart) so browsers get the matching
                  key. Until then scraper responses fail to decrypt — that is expected.
                </p>
              </div>
            ) : null}
          </>
        ) : (
          <p>Loading key status…</p>
        )}

        <div className="w-full flex gap-3 justify-between items-center mt-3">
          <p className="text-type-secondary text-sm">
            Rotating breaks decryption for clients on an old build — redeploy after
            rotating.
          </p>
          <div className="flex gap-3 whitespace-nowrap">
            <Button theme="secondary" loading={checkState.loading} onClick={checkBuild}>
              Check build match
            </Button>
            <Button theme="purple" loading={rotateState.loading} onClick={rotate}>
              Generate new key
            </Button>
          </div>
        </div>
      </Box>
    </>
  );
}
