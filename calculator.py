#!/usr/bin/env python3
"""A small command-line calculator.

Evaluates an arithmetic expression without eval(): the expression is parsed by
Python's own parser, then only the handful of node types a calculator needs are
walked. Anything else — a name, a call, an attribute — is refused rather than
executed, so a string from somebody else can't do anything but arithmetic.

  python calculator.py "2 + 3 * 4"
  python calculator.py            # interactive
"""

import ast
import operator
import sys

BINARY = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
}
UNARY = {ast.UAdd: operator.pos, ast.USub: operator.neg}

# A power is the one operator here that can hang the process on small input:
# 9**9**9 is a number with hundreds of millions of digits.
MAX_EXPONENT = 1000


class CalculatorError(ValueError):
    """The expression isn't arithmetic this calculator will evaluate."""


def _eval(node):
    if isinstance(node, ast.Constant):
        if isinstance(node.value, bool) or not isinstance(node.value, (int, float)):
            raise CalculatorError(f'{node.value!r} is not a number')
        return node.value

    if isinstance(node, ast.BinOp):
        op = BINARY.get(type(node.op))
        if op is None:
            raise CalculatorError(f'{type(node.op).__name__} is not supported')
        left, right = _eval(node.left), _eval(node.right)
        if op is operator.pow and abs(right) > MAX_EXPONENT:
            raise CalculatorError(f'exponent above {MAX_EXPONENT} refused')
        try:
            return op(left, right)
        except ZeroDivisionError:
            raise CalculatorError('division by zero') from None

    if isinstance(node, ast.UnaryOp):
        op = UNARY.get(type(node.op))
        if op is None:
            raise CalculatorError(f'{type(node.op).__name__} is not supported')
        return op(_eval(node.operand))

    raise CalculatorError(f'{type(node).__name__} is not allowed in an expression')


def calculate(expression: str):
    """The value of `expression`, as an int where the result is a whole number."""
    if not expression or not expression.strip():
        raise CalculatorError('nothing to calculate')
    try:
        tree = ast.parse(expression, mode='eval')
    except SyntaxError as exc:
        raise CalculatorError(f"couldn't read that expression: {exc.msg}") from None

    value = _eval(tree.body)
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def _repl() -> int:
    print("Type an expression, or 'quit'.")
    while True:
        try:
            line = input('> ').strip()
        except (EOFError, KeyboardInterrupt):
            print()
            return 0
        if line.lower() in {'quit', 'exit'}:
            return 0
        if not line:
            continue
        try:
            print(calculate(line))
        except CalculatorError as exc:
            print(f'Error: {exc}', file=sys.stderr)


def main() -> int:
    if len(sys.argv) > 1:
        try:
            print(calculate(' '.join(sys.argv[1:])))
            return 0
        except CalculatorError as exc:
            print(f'Error: {exc}', file=sys.stderr)
            return 1
    return _repl()


if __name__ == '__main__':
    sys.exit(main())

