# Reflection

## What I built and why

I built Number Quest, a game where you guess a number that the game has hidden. The game chooses the number at random, from 1 to 30, and you have a limited number of moves (five attempts) to find it. You also get three hints: whether the number is odd or even, whether it is prime, and whether it is divisible by 3 and by 5.

I chose this project because it felt interesting, and I was curious to see how it would take shape as I built it. It is also a good way to start learning, because the rules are simple and I can focus on understanding the technology.

## Challenges

I already know Java and Python, so relating those concepts to C# was a little difficult. I often could not remember the syntax, I mixed it up with Java, and I got a lot of errors. I used AI tools to understand those errors and fix them.

I also ran into some basic errors while writing the Dockerfile, especially with networking. I need to revisit that topic.

## Why I chose SQLite

The project needed to show what I learned along the way, and for databases I used SQLite, which is built into Node.js. Kishore also suggested it. It is lightweight and easy to work with, develop with and demonstrate.

## What the tests caught

The Docker container check in GitHub Actions caught a networking problem. The image was built, but the container health check failed because the server was listening only on 127.0.0.1, so the published port could not reach it. The container configuration was changed so that the server listens on 0.0.0.0. After the change, the GitHub Actions workflow passed.

## What is still open

The .NET backend was built and unit-tested, but Windows Application Control prevented it from running, so it has not been tested in a browser. Kubernetes deployment and container persistence testing are also incomplete because a suitable environment was not available. Firefox testing was not performed because Firefox was not installed.

## What I would do differently

I would add animations, for example when a guess is right or wrong, and clearer signs that show whether the number is higher or lower.

## What I learned

The technology stack was completely new to me, so everything was new learning. I learned the basics of these tools along the way. I still need much more practice and development work to gain more experience.
