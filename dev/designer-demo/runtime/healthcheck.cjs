fetch(process.argv[2], { signal: AbortSignal.timeout(7000) })
  .then((response) => {
    if (!response.ok) process.exitCode = 1;
  })
  .catch(() => {
    process.exitCode = 1;
  });
