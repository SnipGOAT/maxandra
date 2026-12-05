const sharp = require("sharp");
const fs = require("fs");
const path = require("path");

const pngPath = path.join("C:\\Users\\maksi\\Downloads\\0dabdf6841fd070337dc22e5e5471f01.png");
const pngBuffer = fs.readFileSync(pngPath);
const publicDir = path.join("public");

async function generate() {
  // ---- Web icons ----
  // favicon multi-size
  await sharp(pngBuffer).resize(16, 16).png().toFile(path.join(publicDir, "favicon-16x16.png"));
  await sharp(pngBuffer).resize(32, 32).png().toFile(path.join(publicDir, "favicon-32x32.png"));
  await sharp(pngBuffer).resize(48, 48).png().toFile(path.join(publicDir, "favicon-48x48.png"));

  // apple-touch-icon
  await sharp(pngBuffer).resize(180, 180).png().toFile(path.join(publicDir, "apple-touch-icon.png"));

  // Android adaptive
  await sharp(pngBuffer).resize(192, 192).png().toFile(path.join(publicDir, "android-chrome-192x192.png"));
  await sharp(pngBuffer).resize(512, 512).png().toFile(path.join(publicDir, "android-chrome-512x512.png"));

  // favicon.ico from 48x48
  await sharp(path.join(publicDir, "favicon-48x48.png")).toFile(path.join(publicDir, "favicon.ico"));

  console.log("Web icons generated");

  // ---- Android mipmap icons ----
  const androidRes = path.join("android", "app", "src", "main", "res");
  const densities = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
  };
  for (const [dir, size] of Object.entries(densities)) {
    const dirPath = path.join(androidRes, dir);
    fs.mkdirSync(dirPath, { recursive: true });
    await sharp(pngBuffer).resize(size, size).png().toFile(path.join(dirPath, "ic_launcher.png"));
    await sharp(pngBuffer).resize(size, size).png().toFile(path.join(dirPath, "ic_launcher_round.png"));
    await sharp(pngBuffer).resize(size, size).png().toFile(path.join(dirPath, "ic_launcher_foreground.png"));
    console.log(`Android ${dir}: ${size}x${size}`);
  }
  console.log("Android icons generated");

  // ---- iOS AppIcon ----
  const iconDir = path.join("ios", "App", "App", "Assets.xcassets", "AppIcon.appiconset");
  const sizes = [
    ["Icon-20@1x.png", 20, 20, 1, "iphone"],
    ["Icon-20@2x.png", 40, 40, 2, "iphone"],
    ["Icon-20@3x.png", 60, 60, 3, "iphone"],
    ["Icon-29@1x.png", 29, 29, 1, "iphone"],
    ["Icon-29@2x.png", 58, 58, 2, "iphone"],
    ["Icon-29@3x.png", 87, 87, 3, "iphone"],
    ["Icon-40@1x.png", 40, 40, 1, "iphone"],
    ["Icon-40@2x.png", 80, 80, 2, "iphone"],
    ["Icon-40@3x.png", 120, 120, 3, "iphone"],
    ["Icon-60@2x.png", 120, 120, 2, "iphone"],
    ["Icon-60@3x.png", 180, 180, 3, "iphone"],
    ["Icon-20@1x-ipad.png", 20, 20, 1, "ipad"],
    ["Icon-20@2x-ipad.png", 40, 40, 2, "ipad"],
    ["Icon-29@1x-ipad.png", 29, 29, 1, "ipad"],
    ["Icon-29@2x-ipad.png", 58, 58, 2, "ipad"],
    ["Icon-40@1x-ipad.png", 40, 40, 1, "ipad"],
    ["Icon-40@2x-ipad.png", 80, 80, 2, "ipad"],
    ["Icon-76@1x-ipad.png", 76, 76, 1, "ipad"],
    ["Icon-76@2x-ipad.png", 152, 152, 2, "ipad"],
    ["Icon-83.5@2x-ipad.png", 167, 167, 2, "ipad"],
    ["Icon-1024@1x.png", 1024, 1024, 1, "ios-marketing"],
  ];

  const images = [];
  for (const [filename, w, h, scale, idiom] of sizes) {
    await sharp(pngBuffer).resize(w, h).png().toFile(path.join(iconDir, filename));
    const baseSize = (w / scale) + "x" + (h / scale);
    images.push({
      filename: filename,
      idiom: idiom === "ios-marketing" ? "ios-marketing" : idiom,
      platform: "ios",
      scale: scale + "x",
      size: baseSize,
    });
    console.log(`iOS ${filename}: ${w}x${h}`);
  }

  const contents = { images: images, info: { author: "xcode", version: 1 } };
  fs.writeFileSync(path.join(iconDir, "Contents.json"), JSON.stringify(contents, null, 2));
  console.log("iOS AppIcon generated");
}

generate().catch((err) => { console.error(err); process.exit(1); });
