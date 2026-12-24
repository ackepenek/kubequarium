# Contributing

Thank you for your help. Bug reports, ideas and pull requests are welcome.

## Start

You need Go (the version in `go.mod`), Node.js 24 and Google Chrome.

    npm ci
    npm run app
    npm test

`README.md` tells how to run the browser tests and the live test, and what each file does.

## Rules for the code

- Reading is the default. A change of the cluster needs `-allow-write` and a dialog.
- The program never reads Secrets. `kube.go` has the list of what it may call.
- The page says only what Kubernetes told us, never a guess.
- Use simple English in texts, comments and commits.
- Do not add a dependency if a few lines of code do the same.
- Draw new pictures yourself. Do not copy icons or logos.
- Add a test for each change of behaviour.

## Pull requests

- For a big change, open an issue first.
- One pull request has one topic. Add a picture if the page looks different.
- Your work gets the license of the project, Apache-2.0.
