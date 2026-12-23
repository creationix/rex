use lsp_types::Position;

/// The position of a byte offset. LSP counts a line's columns in UTF-16 code units.
pub fn offset_to_position(source: &str, offset: usize) -> Position {
    advance(Position::new(0, 0), source, 0, offset)
}

/// The position of `to`, going on from `from`, whose position is `pos`.
pub fn advance(mut pos: Position, source: &str, from: usize, to: usize) -> Position {
    for (i, ch) in source[from..].char_indices() {
        if from + i >= to {
            break;
        }
        if ch == '\n' {
            pos.line += 1;
            pos.character = 0;
        } else {
            pos.character += ch.len_utf16() as u32;
        }
    }
    pos
}

/// The byte offset of a position, or the end of its line when it's past it.
pub fn position_to_offset(source: &str, pos: Position) -> usize {
    let mut line = 0u32;
    let mut col = 0u32;
    for (i, ch) in source.char_indices() {
        if line == pos.line && (col >= pos.character || ch == '\n') {
            return i;
        }
        if ch == '\n' {
            line += 1;
            col = 0;
        } else {
            col += ch.len_utf16() as u32;
        }
    }
    source.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn columns_are_utf16_code_units() {
        // é is 2 bytes and 1 unit, 😀 4 bytes and 2 units
        let source = "a\n\"é😀\" x";
        let x = source.find('x').unwrap();
        assert_eq!(offset_to_position(source, x), Position::new(1, 6));
        assert_eq!(position_to_offset(source, Position::new(1, 6)), x);
        assert_eq!(position_to_offset(source, Position::new(0, 9)), 1);
        let quote = source.find('"').unwrap();
        assert_eq!(advance(Position::new(1, 0), source, quote, x), Position::new(1, 6));
    }
}
