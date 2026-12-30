"""Create a portable source distribution. Only include the allowlisted runtime files."""
from base64 import b64encode
from pathlib import Path
import re
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
FILES = [
    'Start CaptionCue.bat',
    'captioncue/__init__.py', 'captioncue/__main__.py', 'captioncue/signspeak.py',
    'captioncue/index.html', 'captioncue/style.css', 'captioncue/app.js', 'captioncue/asl.js',
    'captioncue/reading.js', 'captioncue/study.js', 'captioncue/editor.js',
    'captioncue/questions.js', 'captioncue/questions.py',
    'captioncue/question.webm', 'captioncue/question.mp4',
    'captioncue/guide.js', 'captioncue/example.mp4', 'captioncue/example.webm',
    'captioncue/assistant.py', 'captionist/class_ai.py',
    'captionist/web_reader_source.py', 'captionist/settings.py',
]
for family in ('atkinson-hyperlegible', 'lexend', 'opendyslexic'):
    FILES.extend(f'web/fonts/{family}-{weight}.woff2' for weight in (400, 700))
    FILES.append(f'web/fonts/OFL-{family}.txt')
FILES.extend(['web/vendor/katex/' + name for name in ('katex.min.js', 'katex.min.css', 'LICENSE.txt')])
FILES.extend(path.relative_to(ROOT).as_posix() for path in (ROOT / 'web/vendor/katex/fonts').glob('*.woff2'))


def offline_demo():
    """Bundle the real notebook and the two encodings of the quiz clip for file:// use."""
    def embed(path, mime):
        return 'data:' + mime + ';base64,' + b64encode(path.read_bytes()).decode('ascii')

    app = ROOT / 'captioncue'
    page = (app / 'index.html').read_text(encoding='utf8')
    page = page.replace('<html lang="en">', '<html lang="en" data-demo>')
    page = page.replace('<head>', """<head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; media-src data: blob:; connect-src data:; form-action 'none'; base-uri 'none'">""")
    page = re.sub(r'<link [^>]+>', '', page)
    css = (app / 'style.css').read_text(encoding='utf8')
    licenses = []
    for asset in FILES:
        if asset.startswith('web/fonts/') and asset.endswith('.woff2'):
            css = css.replace(asset[3:], embed(ROOT / asset, 'font/woff2'))
        if asset.startswith('web/fonts/OFL-'):
            licenses.append((ROOT / asset).read_text(encoding='utf8'))
    css += """
    #configure,#signSettings,#addSource,#shortcuts,#ask,#aiNotes,#begin,.auto,
    label:has(#math),#panelSettings { display:none !important }
    """
    page = page.replace('</head>', '<style>' + css + '</style></head>')
    scripts = re.findall(r'<script defer src="/([^/"]+.js)"></script>', page)
    page = re.sub(r'<script defer [^>]+></script>', '', page)
    for ext in ('mp4', 'webm'):
        for name in ('example.' + ext, 'question.' + ext):
            page = page.replace('/' + name, embed(app / name, 'video/' + ext))
    page = page.replace('Read live captions alongside your notes. Missed a moment? Watch it in American Sign Language with Sign-Speak.',
                        'Type a note, catch up in ASL, then try voicing a sample question. No installation or account needed.')
    page = page.replace('Choose a source, then use <strong>ASL</strong> beside any caption to see it signed.',
                        'Try the sample class here. For live captions and new translations, start the full app.')
    inline = ''.join('<script>' + (app / name).read_text(encoding='utf8') + '\n</script>' for name in scripts)
    return page.replace('</body>', inline + '</body>') + '\n<!--' + '\n'.join(licenses) + '-->'


def package():
    dest = ROOT / 'output' / 'CaptionCue.zip'
    dest.parent.mkdir(exist_ok=True)
    demo = dest.with_name('CaptionCue-demo.html')
    demo.write_text(offline_demo(), encoding='utf8')
    with ZipFile(dest, 'w', ZIP_DEFLATED) as archive:
        archive.write(demo, demo.name)
        for name in FILES:
            archive.write(ROOT / name, name)
        archive.write(ROOT / 'README.md', 'README.md')
        archive.writestr('captionist/__init__.py', '')
        archive.writestr('requirements.txt', 'python-dotenv>=1,<2\nav>=16,<19\n')
        archive.writestr('.env.example', 'SIGNSPEAK_API_KEY=\n')
    print(dest)


if __name__ == '__main__':
    package()
