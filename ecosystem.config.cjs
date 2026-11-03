module.exports = {
  apps: [
    {
      name: "p-stream",
      script: "server.js",
      cwd: "/home/z/my-project/pstream-deploy/pstream24",
      env: {
        NODE_ENV: "production",
        PORT: 3000,
        HOST: "0.0.0.0",
        // Anime metadata is fetched DIRECTLY from AniList (graphql.anilist.co)
        // in the browser — the old Jikan/MAL proxy env vars are gone.
        // Optional generic rotating-proxy tunnel for rate-limited upstreams:
        // ROTATING_PROXY_URL: "http://user:pass@host:port",
        // Redis cache (only used by proxy routes that set cacheTtl —
        // none do by default; anime metadata is cached client-side).
        REDIS_URL: "redis://default:anilist24@r5q1yih3k7bih9kdnps5yk8k:6379/0",
        // ADMIN_KEY locks POST /api/admin/rotate-stream-key (one-click
        // stream-key rotation in /admin). Uncomment on the SERVER copy of
        // this file with a long random secret — generate one with:
        //   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
        // Keep the real value out of this committed file.
        ADMIN_KEY: "c7ea0066d0a8ebeb51275f90f20b1aecfc35662a3d882610528218b909523c5a",
        // ADMIN_KEY: "paste-the-generated-secret-here",
      },
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      max_restarts: 5,
    },
  ],
};
