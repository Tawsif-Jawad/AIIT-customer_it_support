"""Fixed offline test payload for the isolated SOCC guest."""
import sys

if sys.argv[1:] == ['--version']:
    print('socc-office-diagnostic 1.0.0')
elif sys.argv[1:] == ['--check']:
    print('office diagnostic OK')
else:
    raise SystemExit(2)
