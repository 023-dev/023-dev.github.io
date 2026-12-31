import type { ImageMetadata } from "astro";
import developerWriting from "../assets/books/developer-writing.jpg";
import effectiveJava from "../assets/books/effective-java.jpg";
import growingTogether from "../assets/books/growing-together.jpg";
import httpDefinitiveGuide from "../assets/books/http-definitive-guide.jpg";
import operatingSystemConcepts from "../assets/books/operating-system-concepts.jpg";
import optimizingJava from "../assets/books/optimizing-java.jpg";
import realMysql from "../assets/books/real-mysql.jpg";

export interface Book {
	/** 글 목록 주소: /books/<slug>/ */
	slug: string;
	title: string;
	cover: ImageMetadata;
	/** 글 frontmatter의 series 값. 공개 글이 없으면 표지만 보여 준다. */
	series: string;
}

// 위에 있는 책이 책장 앞쪽에 놓인다.
export const books: Book[] = [
	{ slug: "operating-system-concepts", title: "운영체제", cover: operatingSystemConcepts, series: "운영체제" },
	{ slug: "optimizing-java", title: "자바 최적화", cover: optimizingJava, series: "자바 최적화" },
	{ slug: "http-definitive-guide", title: "HTTP 완벽 가이드", cover: httpDefinitiveGuide, series: "HTTP 완벽 가이드" },
	{ slug: "real-mysql", title: "Real MySQL 8.0 1권", cover: realMysql, series: "Real MySQL 8.0" },
	{ slug: "growing-together", title: "함께 자라기", cover: growingTogether, series: "함께 자라기" },
	{ slug: "developer-writing", title: "개발자의 글쓰기", cover: developerWriting, series: "개발자의 글쓰기" },
	{ slug: "effective-java", title: "이펙티브 자바 3판", cover: effectiveJava, series: "Effective Java" },
];
