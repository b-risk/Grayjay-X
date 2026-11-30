### Grayjay X
This plugin adds support for X (Twitter), allowing you to use it in Grayjay.

### Installation
You can install the plugin by scanning this QR code:  
![QR Code](https://raw.githubusercontent.com/b-risk/Grayjay-X/refs/heads/main/qr-code.png)

Alternatively, you can add it manually by using this link:
```
grayjay://plugin/https://raw.githubusercontent.com/b-risk/Grayjay-X/refs/heads/main/XConfig.json
```

### Features
- [x] Video playback & metadata
- [x] Image & text post support
- [x] Mixed channel timelines (videos and posts)
- [x] Video searches
- [x] Channel searches
- [x] Comments support
- [x] Automatic fallback across Nitter instances, ranked by openness
- [x] Anubis bot challenges solved automatically in the background
- [x] Cloudflare captcha support via the Grayjay captcha window
- [x] Preferred instance, media-only feed and videos-only search settings


### Contributions
Contributions are welcome, feel free to submit pull requests if you think you can improve something or fix a bug.

### Signing
```bash
# Generate keypair
ssh-keygen -t rsa -b 2048 -m PEM -f ./Signatures/private-key.pem

# Encode it in Base64 and set the environment variable
export SIGNING_PRIVATE_KEY="$(base64 -w 0 ./Signatures/private-key.pem)"

# Run the sign script:
sh ./sign-script.sh ./XScript.js ./XConfig.json
```

## AI Disclosure
For full transparency, LLM assisted tools were used in the creation of this project.