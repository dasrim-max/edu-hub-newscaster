#!/usr/bin/env bash
# 시험 파일 다시 만들기(보통은 필요 없음: tests/fixtures/ 에 들어 있다). espeak-ng(한국어)와 ffmpeg 가 필요하다.
#   bash tests/make-fixtures.sh
# speech.wav: 16kHz 한 채널 47초. 문장 사이 쉼, 더듬다 멈춘 말, 같은 말 다시 하기, 장면 처음부터 다시 찍기, 앞뒤 빈 곳 + 약한 잡음
# clip.webm : speech.wav + 움직이는 시험 그림(화면 시험에서 '불러오기'로 넣는 장면 영상)
set -euo pipefail
OUT="$(cd "$(dirname "$0")" && pwd)/fixtures"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
cd "$TMP"
say() { espeak-ng -v ko -s "$2" -p "$3" -w "x_$1.wav" "$4"; ffmpeg -loglevel error -y -i "x_$1.wav" -ar 16000 -ac 1 "r_$1.wav"; }
sil() { ffmpeg -loglevel error -y -f lavfi -i anullsrc=r=16000:cl=mono -t "$2" "$1.wav"; }
say a 150 50 "안녕하세요 우리 반 뉴스입니다"
say b1 150 50 "오늘의 주요 뉴스는 학교 운동회 소식입니다"
say b2 140 58 "오늘의 주요 뉴스는 학교 운동회 소식입니다"
say c 150 50 "운동회는 다음 주 금요일에 열립니다"
say d 150 50 "오늘은 날씨가 맑고 따뜻하겠습니다"
say e 150 50 "오늘은 급식으로 비빔밥이 나옵니다"
say f1 150 50 "학생들은 체육복을 입고 오세요"
say f2 150 50 "응원 도구도 챙겨 주세요"
say g1 135 62 "학생들은 체육복을 입고 오세요"
say g2 160 45 "응원 도구도 챙겨 주세요"
ffmpeg -loglevel error -y -i r_b1.wav -t 0.9 r_b1cut.wav
sil s06 0.6; sil s08 0.8; sil s10 1.0; sil s25 2.5; sil s30 3.0; sil s40 4.0
printf "file '%s'\n" s25.wav r_a.wav s06.wav r_b1cut.wav s10.wav r_b2.wav s30.wav r_c.wav s08.wav r_d.wav s08.wav r_e.wav \
  s10.wav r_f1.wav s06.wav r_f2.wav s10.wav r_g1.wav s06.wav r_g2.wav s40.wav > list.txt
ffmpeg -loglevel error -y -f concat -safe 0 -i list.txt -c pcm_s16le clean.wav
ffmpeg -loglevel error -y -i clean.wav -f lavfi -i "anoisesrc=c=pink:a=0.006:r=16000:seed=7" \
  -filter_complex "[0][1]amix=inputs=2:duration=first:normalize=0" -ar 16000 -ac 1 "$OUT/speech.wav"
ffmpeg -loglevel error -y -f lavfi -i "testsrc=size=320x180:rate=15" -i "$OUT/speech.wav" -shortest \
  -c:v libvpx -b:v 150k -c:a libopus -b:a 32k -ar 48000 -ac 1 "$OUT/clip.webm"
echo "만들었어요: $OUT/speech.wav, $OUT/clip.webm"
