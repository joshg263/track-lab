// Builds the game into the iPhone project and, on a Mac, opens it in Xcode.
import { cpSync, rmSync } from 'node:fs';
import { execSync } from 'node:child_process';
execSync('npm run build', { stdio: 'inherit' });
rmSync('ios/TrackLab/web', { recursive: true, force: true });
cpSync('dist', 'ios/TrackLab/web', { recursive: true });
console.log('Game copied into ios/TrackLab/web');
if (process.platform === 'darwin' && !process.env.CI) execSync('open ios/TrackLab.xcodeproj');
