# 分册 02-13：Java 8 要点与排错套路

> 来源：《Java 业务开发常见错误 100 例》第 31–33 讲（加餐）。本册是 [AGENT.md](../../AGENT.md) 的分册之一。
> 规则词义：`MUST` = 必须，`MUST NOT` = 禁止，`SHOULD` = 建议。

## 一、Java 8 关键知识点（一）

### 1.1 匿名类未替换为 Lambda 表达式

**症状**：代码中出现 `new Thread(new Runnable() { @Override public void run() {...} })`、`new Comparator<X>() {...}` 这类「只有一个抽象方法」的匿名内部类；方法体往往只有一行语句。IDEA 的 Inspect Code 在把「匿名类型可用 Lambda 替换」规则调成 Error 级别后会直接报错。

**错误写法**：

```java
new Thread(new Runnable() {
    @Override
    public void run() {
        System.out.println("hello1");
    }
}).start();
```

**正确写法**：

```java
new Thread(() -> System.out.println("hello2")).start();
```

**规则**：
- MUST 把仅含单一抽象方法实现的匿名类改写为 Lambda 表达式或方法引用。
- MUST NOT 把 Lambda 表达式理解为匿名类的语法糖，原文明确说明「实现上，Lambda 表达式并不是匿名类的语法糖」。
- SHOULD 在阅读他人 Java 8 代码吃力时，用 IDE 把 Lambda/Stream 反向重构为循环或匿名类写法来辅助理解。

**原文依据**：第 31 讲，分别用匿名类和 Lambda 创建线程打印字符串，并说明 Lambda 的初衷是简化匿名类语法、让 Java 走向函数式编程。
**例外/边界**：原文未涉及。

### 1.2 函数式接口的选型与自定义

**症状**：需要「传一段行为」时随手定义新接口，而 `java.util.function` 包中已有的标准接口（`Supplier`、`Predicate`、`Consumer`、`Function`、`BinaryOperator` 等）本可直接复用；或把接口写成含多个抽象方法导致无法用 Lambda 实现。

**错误写法**：

```java
// 自定义一个"取数据"接口，其实等价于标准 Supplier
public interface MyGetter { String fetch(); }
```

**正确写法**：

```java
// Supplier：无入参、有返回值，抽象方法 get
Supplier<String> stringSupplier = () -> "OK";
Supplier<String> supplier = String::new;              // 构造方法引用

// Predicate：入参 -> boolean，抽象方法 test，可用 and 组合条件
Predicate<Integer> positiveNumber = i -> i > 0;
Predicate<Integer> evenNumber = i -> i % 2 == 0;
assertTrue(positiveNumber.and(evenNumber).test(2));

// Consumer：消费一个数据，抽象方法 accept，可用 andThen 串联
Consumer<String> println = System.out::println;
println.andThen(println).accept("abcdefg");

// Function：入参 -> 出参，抽象方法 apply，可用 andThen 串联转换
Function<String, String> upperCase = String::toUpperCase;
Function<String, String> duplicate = s -> s.concat(s);
assertThat(upperCase.andThen(duplicate).apply("test"), is("TESTTEST"));

// BinaryOperator：两个同类型入参 -> 一个同类型出参
BinaryOperator<Integer> add = Integer::sum;
BinaryOperator<Integer> subtraction = (a, b) -> a - b;
assertThat(subtraction.apply(add.apply(1, 2), 3), is(0));
```

**规则**：
- MUST 用 `@FunctionalInterface` 标注自定义函数式接口，并保证其中只有一个抽象方法。
- MUST 在自定义函数式接口前先确认 `java.util.function` 包中的 43 个标准函数式接口能否满足需求，尽可能重用标准接口，因为熟悉的标准接口可读性更好。
- MUST 用 Lambda 表达式或方法引用为函数式接口生成实例，把函数当作可传递的数据。
- MUST NOT 在函数式接口中新增第二个抽象方法，否则该接口无法隐式转换成 Lambda 表达式。

**原文依据**：第 31 讲，`java.util.function` 各接口的示例代码，以及「尽可能重用这些接口」的建议。
**例外/边界**：原文只演示了 `Supplier`、`Predicate`、`Consumer`、`Function`、`BinaryOperator`；`BiFunction` 等其他标准接口原文未涉及。

### 1.3 方法引用的三种可用形式

**症状**：把 `String::new`、`Integer::sum`、`System.out::println` 这类已有方法，重新用 `x -> ...` 的 Lambda 再包一层，代码冗余。

**错误写法**：

```java
Supplier<String> supplier = () -> new String();
Function<String, String> upperCase = s -> s.toUpperCase();
Consumer<String> println = s -> System.out.println(s);
```

**正确写法**：

```java
Supplier<String> supplier = String::new;              // 构造方法引用
BinaryOperator<Integer> add = Integer::sum;           // 静态方法引用
Function<String, String> upperCase = String::toUpperCase; // 实例方法引用（未绑定接收者）
Consumer<String> println = System.out::println;       // 实例方法引用（绑定到 System.out 实例）
```

**规则**：
- MUST 优先使用方法引用（`::`）替代仅做转发的 Lambda。
- MUST 保证方法引用的签名与目标函数式接口的抽象方法签名一致（参数个数、返回类型、受检异常兼容）。

**原文依据**：第 31 讲，用 Lambda 和方法引用分别构造 `Supplier`、`Function`、`Consumer`、`BinaryOperator` 的实例。
**例外/边界**：原文只演示了构造方法引用、静态方法引用与两种实例方法引用，未系统列举方法引用的全部形式分类。

### 1.4 接口默认方法（`default`）被误认为破坏函数式接口

**症状**：看到 `Function` 中除 `apply` 外还有 `compose`、`andThen`，误判它不是函数式接口，于是放弃用 Lambda 实现。

**错误写法**：

```java
// 误以为有多个方法就不能用 Lambda
Function<String, String> f = new Function<String, String>() {
    @Override public String apply(String t) { return t; }
};
```

**正确写法**：

```java
@FunctionalInterface
public interface Function<T, R> {
    R apply(T t);

    default <V> Function<V, R> compose(Function<? super V, ? extends T> before) {
        Objects.requireNonNull(before);
        return (V v) -> apply(before.apply(v));
    }

    default <V> Function<T, V> andThen(Function<? super R, ? extends V> after) {
        Objects.requireNonNull(after);
        return (T t) -> after.apply(apply(t));
    }
}
```

**规则**：
- MUST 只把抽象方法计入函数式接口的判定，`default` 方法与 `static` 方法不影响「只有一个抽象方法」这一约束。
- MUST 用 `andThen`/`compose` 组合既有函数式接口来复用逻辑，而不是重复编写包装方法。
- SHOULD 把大段逻辑中「变化的部分」抽象为函数式接口，由外部方法提供函数实现，从而复用方法内的整体处理逻辑。

**原文依据**：第 31 讲，`Function` 接口源码示例，说明 `default` 关键字既满足「只有一个抽象方法」又能提供额外功能。
**例外/边界**：原文未涉及。

### 1.5 手写循环做集合的转换、过滤与聚合

**症状**：方法里先建临时中间集合（`new ArrayList<>()`）再 `for` 循环 add，接着第二个 `for` 循环里 `if` 过滤、累加计数，最后手工判断分母是否为 0 再求平均。

**错误写法**：

```java
List<Point2D> point2DList = new ArrayList<>();
for (Integer i : ints) {
    point2DList.add(new Point2D.Double((double) i % 3, (double) i / 3));
}
double total = 0;
int count = 0;
for (Point2D point2D : point2DList) {
    if (point2D.getY() > 1) {
        total += point2D.distance(0, 0);
        count++;
    }
}
return count > 0 ? total / count : 0;
```

**正确写法**：

```java
double streamResult = ints.stream()
        .map(i -> new Point2D.Double((double) i % 3, (double) i / 3)) // 传入 Function，做对象转换
        .filter(point -> point.getY() > 1)                            // 传入 Predicate，只留 true 的数据
        .mapToDouble(point -> point.distance(0, 0))                   // 转换为 double
        .average()                                                    // 返回 OptionalDouble
        .orElse(0);                                                   // 无值时给默认值
```

**规则**：
- MUST 用 `map` 完成对象转换、`filter` 完成布尔过滤、`mapToDouble`/`mapToInt` 完成基本类型转换、`average`/`sum`/`count` 完成聚合，替代临时集合加两段 `for` 循环。
- MUST 处理聚合结果可能为空的情况（如 `average()` 返回 `OptionalDouble`，用 `orElse(0)` 兜底），不要因为 Stream 写法好看就丢掉「`count` 可能为 0」的边界判断。
- SHOULD 从 List 的 `filter` 与 `map` 这两个最常用的 API 开始，把项目中的遍历筛选、转换逐步改写为 Stream。

**原文依据**：第 31 讲，约 20 行手写循环与一行 Stream 链式调用的对比，并强调通过方法名即可知晓在做什么。
**例外/边界**：原文未涉及。

### 1.6 用 `if-else` 逐层判空，而不是 Optional

**症状**：方法中层层 `if (x != null)` 嵌套取值；或用了 `Optional` 却直接 `get()` 而不给默认值，把 `NoSuchElementException` 抛给了调用方。

**错误写法**：

```java
Product product = null;
if (cache.containsKey(id)) {
    product = cache.get(id);
} else {
    for (Product p : Product.getData()) {
        if (p.getId().equals(id)) { product = p; break; }
    }
    if (product != null) { cache.put(id, product); }
}
return product;
```

**正确写法**：

```java
assertThat(Optional.of(1).get(), is(1));                                  // get 取实际值
assertThat(Optional.ofNullable(null).orElse("A"), is("A"));               // 无值时给默认值
assertFalse(OptionalDouble.empty().isPresent());                          // isPresent 判断有无数据
assertThat(Optional.of(1).map(Math::incrementExact).get(), is(2));        // map 级联转换，不会 NPE
assertThat(Optional.of(1).filter(i -> i % 2 == 0).orElse(null), is(nullValue())); // filter 后级联 orElse
Optional.empty().orElseThrow(IllegalArgumentException::new);              // 无值抛异常
```

**规则**：
- MUST 用 `Optional.ofNullable(...).orElse(...)` 表达「可能为空时取默认值」，用 `orElseThrow(...)` 表达「为空即失败」，用 `map` 做级联转换以避免级联调用中的空指针。
- MUST 区分 `OptionalDouble`/`OptionalInt`/`OptionalLong`（服务于基本类型的可空对象）与用于引用类型的 `Optional`。
- MUST NOT 在 `Optional` 有值语义不明的场景直接调用 `get()` 而不提供兜底分支。
- SHOULD 用 `Optional` 的 fluent API 收敛冗长的 `if-else` 判空逻辑。

**原文依据**：第 31 讲，`optional()` 测试方法逐条演示 `get`、`ofNullable`+`orElse`、`isPresent`、`map`、`filter`、`orElseThrow`。
**例外/边界**：原文只演示了 `map` 做级联转换与 `orElse`/`orElseThrow` 取值，`flatMap` 与 `orElseGet` 的差异原文未涉及，不要凭印象套用。

### 1.7 手写「先查缓存、再回源、再写缓存」

**症状**：`containsKey` + `get` + 遍历数据源 + `put` 四段式缓存代码；并发下还有检查与写入之间的竞态。

**错误写法**：

```java
if (cache.containsKey(id)) { ... } else { ...; cache.put(id, product); }
```

**正确写法**：

```java
private Product getProductAndCacheCool(Long id) {
    return cache.computeIfAbsent(id, i ->            // Key 不存在时用 Function 提供取值过程
            Product.getData().stream()
                    .filter(p -> p.getId().equals(i))
                    .findFirst()                     // 得到 Optional<Product>
                    .orElse(null));                  // 找不到用 null
}
```

**规则**：
- MUST 用 `ConcurrentHashMap.computeIfAbsent(key, mappingFunction)` 替代「`containsKey` 判断 + `get` + `put`」的手写缓存。
- MUST 知晓 `computeIfAbsent` 的等价语义：`map.get(key) == null` 时才调用 `mappingFunction.apply(key)`，且只有返回值非 `null` 才 `put`。

**原文依据**：第 31 讲，`getProductAndCache` 与 `getProductAndCacheCool` 两个版本对比，并给出 `computeIfAbsent` 的等价伪代码。
**例外/边界**：原文未涉及。

### 1.8 递归搜索与受检异常的包装

**症状**：用递归手写目录遍历；或在 `Stream` 的 `map`/`flatMap` 中直接调用 `Files.readAllLines` 等抛受检异常的方法，导致 Lambda 无法编译。

**错误写法**：

```java
pathStream.flatMap(path -> Files.readAllLines(path).stream()); // 受检异常 IOException 无法在 Lambda 中抛出
```

**正确写法**：

```java
try (Stream<Path> pathStream = Files.walk(Paths.get("."))) {      // 无限深度，递归遍历文件夹
    pathStream.filter(Files::isRegularFile)                       // 只查普通文件
            .filter(FileSystems.getDefault().getPathMatcher("glob:**/*.java")::matches)
            .flatMap(ThrowingFunction.unchecked(path ->
                    Files.readAllLines(path).stream()
                            .filter(line -> Pattern.compile("public class").matcher(line).find())
                            .map(line -> path.getFileName() + " >> " + line)))
            .forEach(System.out::println);
}

@FunctionalInterface
public interface ThrowingFunction<T, R, E extends Throwable> {
    static <T, R, E extends Throwable> Function<T, R> unchecked(ThrowingFunction<T, R, E> f) {
        return t -> {
            try { return f.apply(t); }
            catch (Throwable e) { throw new RuntimeException(e); }
        };
    }
    R apply(T t) throws E;
}
```

**规则**：
- MUST 用 `Files.walk` 返回的 `Stream<Path>` 配合 `filter`/`flatMap` 实现递归搜索，并把该 Stream 放进 try-with-resources 关闭。
- MUST 用自定义函数式接口（如 `ThrowingFunction`）的静态方法把受检异常转换为运行时异常，而不是在 Lambda 中塞入大段 try-catch。

**原文依据**：第 31 讲，`filesExample` 测试方法用两行代码实现「递归搜索 + grep public class」，并给出 `ThrowingFunction` 源码。
**例外/边界**：原文未涉及。

### 1.9 并行流与公共 ForkJoinPool

**症状**：用 `parallel()`/`parallelStream()` 却期望结果有序；在业务代码里用 `System.setProperty("java.util.concurrent.ForkJoinPool.common.parallelism", ...)` 调大公共线程池并行度，而该操作在应用启动之后才执行。

**错误写法**：

```java
IntStream.rangeClosed(1, 100).parallel().forEach(i -> System.out.println(i)); // 输出顺序不确定
```

**正确写法**：

```java
// 应用启动阶段就设置公共 ForkJoinPool 并行度，否则不生效
System.setProperty("java.util.concurrent.ForkJoinPool.common.parallelism", String.valueOf(threadCount));

// 需要可控并行度时，自定义 ForkJoinPool 再提交
ForkJoinPool forkJoinPool = new ForkJoinPool(threadCount);
forkJoinPool.execute(() -> IntStream.rangeClosed(1, taskCount).parallel().forEach(i -> increment(atomicInteger)));
forkJoinPool.shutdown();
forkJoinPool.awaitTermination(1, TimeUnit.HOURS);

// 或指定线程池异步执行
CompletableFuture.runAsync(() -> IntStream.rangeClosed(1, taskCount).parallel()
        .forEach(i -> increment(atomicInteger)), forkJoinPool).get();
```

**规则**：
- MUST NOT 依赖并行流的执行顺序；需要顺序时用 `forEachOrdered`。
- MUST 知晓直接使用 `parallel()`/`parallelStream()` 走的是公共 `ForkJoinPool.commonPool()`，默认并行度为 CPU 核心数 -1（并行流还会占用主线程，因此 -1 也能用满所有 CPU 核心）。
- MUST 在应用启动时设置 `java.util.concurrent.ForkJoinPool.common.parallelism`；一旦 `ForkJoinPool` 类被加载（其公共线程池在静态代码块中初始化），后续再设置系统属性也不会生效。
- MUST 知晓公共 `ForkJoinPool` 被多个业务共享，强行调大并行度会造成互相干扰。
- SHOULD 在业务代码中重用线程池，而不是像示例那样直接声明新线程池、用完即关。
- SHOULD 在性能敏感场景通过性能测试决定采用线程池、并行流还是 `ForkJoinPool`；原文指出业务代码中「使用线程池」与「直接使用并行流」两种方式比较常用。

**原文依据**：第 31 讲并行流章节，用 `thread`、`threadpool`、`forkjoin`、`stream`、`completableFuture` 五种方式执行 10000 次任务做对比，并解释 `ForkJoinPool` 与 `ThreadPoolExecutor` 的队列差异（前者 n 并行度 n 个独立队列，后者共享队列）。
**例外/边界**：原文指出五种方式耗时都在 5.4 秒到 6 秒之间，该结果只证明并行度设置有效，并非性能比较；`ForkJoinPool` 更适合大任务拆小任务并行执行，`ThreadPoolExecutor` 更适合许多独立任务并发执行。

## 二、Java 8 关键知识点（二）

### 2.1 创建流的五种方式

**症状**：需要构造数据流时只会 `list.stream()`，遇到「造 10 条测试数据」「生成无限序列」「处理 int/double 基本类型」就退回到手写 `for` 循环 + `new ArrayList<>()`。

**错误写法**：

```java
List<Product> list = new ArrayList<>();
for (int i = 1; i <= 10; i++) {
    list.add(new Product((long) i, "product" + i, i * 100.0));
}
```

**正确写法**：

```java
Arrays.asList("a1", "a2", "a3").stream().forEach(System.out::println); // 集合/数组 -> 流
Arrays.stream(new int[]{1, 2, 3}).forEach(System.out::println);
Stream.of("a", "b", "c").forEach(System.out::println);                 // 直接传入多个元素
Stream.of(1, 2, "a").map(item -> item.getClass().getName()).forEach(System.out::println);
Stream.iterate(2, item -> item * 2).limit(10).forEach(System.out::println);        // 迭代构造无限流
Stream.generate(Math::random).limit(10).forEach(System.out::println);              // Supplier 构造无限流
IntStream.range(1, 3).forEach(System.out::println);                    // 基本类型流
IntStream.rangeClosed(1, 10)
        .mapToObj(i -> new Product((long) i, "product" + i, i * 100.0))
        .collect(toList());                                            // 一行代码替代 for 循环造数据
```

**规则**：
- MUST 掌握并区分五种创建方式：`stream()` 转换集合/数组、`Stream.of` 传多个元素、`Stream.iterate` 迭代构造无限流、`Stream.generate` 由 `Supplier` 构造无限流、`IntStream`/`DoubleStream` 构造基本类型流。
- MUST 为 `Stream.iterate`、`Stream.generate` 构造的无限流显式加上 `limit` 限制元素个数。
- SHOULD 用 `IntStream.rangeClosed(...).mapToObj(...).collect(toList())` 替代「`for` 循环 + 手动 `add`」生成数据。
- MUST 区分 `IntStream.range`（不含右端点）与 `IntStream.rangeClosed`（含右端点）。

**原文依据**：第 32 讲「创建流」小节，五种方式各配一段 `@Test` 代码。
**例外/边界**：原文未涉及。

### 2.2 过滤与转换：`filter` 叠加与 `map`/`mapToLong` 替代双重遍历

**症状**：用中间集合收集过滤结果，多个过滤条件 `&&` 堆积在一个 `if` 里；统计嵌套集合（订单里的商品明细）时用两层 `forEach` 加外部累加器（`LongAdder`）手工累加。

**错误写法**：

```java
LongAdder longAdder = new LongAdder();
orders.stream().forEach(order ->
        order.getOrderItemList().forEach(orderItem -> longAdder.add(orderItem.getProductQuantity())));
```

**正确写法**：

```java
// 连续叠加 filter 完成多次条件过滤（类似 SQL where）
orders.stream()
        .filter(Objects::nonNull)                                                        // 过滤 null 值
        .filter(order -> order.getPlacedAt().isAfter(LocalDateTime.now().minusMonths(6))) // 最近半年
        .filter(order -> order.getTotalPrice() > 40)                                      // 金额大于 40
        .forEach(System.out::println);

// 两次 mapToLong + sum，无需中间变量
orders.stream().mapToLong(order -> order.getOrderItemList().stream()
        .mapToLong(OrderItem::getProductQuantity).sum()).sum();
```

**规则**：
- MUST 用多个连续 `filter` 表达多个过滤条件，而不是构造中间集合或在单个 `if` 中堆叠条件。
- MUST 用 `map`（转换/投影，类似 SQL `select`）与 `mapToLong`/`mapToDouble`/`mapToInt` 完成统计，MUST NOT 为统计引入 `LongAdder` 之类的外部可变中间变量。
- MUST 在过滤前用 `filter(Objects::nonNull)` 处理集合中的 `null` 元素，避免后续取值 NPE。

**原文依据**：第 32 讲 `filter`、`map` 小节，以「最近半年金额大于 40 的订单」和「统计所有订单商品数量」两个场景对比。
**例外/边界**：原文未涉及。

### 2.3 `flatMap` 与 `map` 的区别（展开/扁平化）

**症状**：对「订单 → 商品明细」这种一对多结构直接写 `map(order -> order.getOrderItemList())`，得到 `Stream<List<OrderItem>>`，后续无法直接对 `OrderItem` 做统计。

**错误写法**：

```java
orders.stream().map(order -> order.getOrderItemList())   // Stream<List<OrderItem>>，类型不对
        .mapToDouble(item -> item.getProductQuantity() * item.getProductPrice()); // 编译不通过
```

**正确写法**：

```java
// flatMap：map 把每个元素替换为一个流，然后展开这个流
orders.stream()
        .flatMap(order -> order.getOrderItemList().stream())
        .mapToDouble(item -> item.getProductQuantity() * item.getProductPrice()).sum();

// flatMap + mapToDouble 等价于 flatMapToDouble
orders.stream()
        .flatMapToDouble(order -> order.getOrderItemList()
                .stream().mapToDouble(item -> item.getProductQuantity() * item.getProductPrice()))
        .sum();
```

**规则**：
- MUST 在「元素本身是集合、需要把内层元素摊平后统一处理」时使用 `flatMap`（语义相当于 `map` + `flat`），MUST NOT 用 `map` 得到 `Stream<List<T>>` 后再硬做下游操作。
- SHOULD 在 `flatMap` 之后紧跟 `mapToDouble`/`mapToInt` 的场景改用 `flatMapToDouble`/`flatMapToInt`。

**原文依据**：第 32 讲 `flatMap` 小节，两种方式统计所有订单总价格，原文说明二者「可以得到相同的结果，并无本质区别」。
**例外/边界**：原文未涉及。

### 2.4 `sorted`、`distinct`、`skip` & `limit`

**症状**：排序时自己实现 `Comparator` 并写 `(a, b) -> b.getX().compareTo(a.getX())` 表达倒序；分页时手工 `subList` 或先 `collect` 成 List 再截取；去重时用 `Set` 中转。

**错误写法**：

```java
List<Order> tmp = new ArrayList<>();
for (Order order : orders) { if (order.getTotalPrice() > 50) tmp.add(order); }
tmp.sort((a, b) -> b.getTotalPrice().compareTo(a.getTotalPrice()));
List<Order> top5 = tmp.subList(0, Math.min(5, tmp.size()));
```

**正确写法**：

```java
// 大于 50 的订单，按订单价格倒序取前 5
orders.stream().filter(order -> order.getTotalPrice() > 50)
        .sorted(comparing(Order::getTotalPrice).reversed())
        .limit(5)
        .forEach(System.out::println);

// 去重的下单用户；所有购买过的商品名（flatMap + map + distinct）
orders.stream().map(order -> order.getCustomerName()).distinct().collect(joining(","));
orders.stream().flatMap(order -> order.getOrderItemList().stream())
        .map(OrderItem::getProductName).distinct().collect(joining(","));

// 按下单时间排序取前 2；取第 3、第 4 个
orders.stream().sorted(comparing(Order::getPlacedAt))
        .map(order -> order.getCustomerName() + "@" + order.getPlacedAt()).limit(2).forEach(System.out::println);
orders.stream().sorted(comparing(Order::getPlacedAt))
        .map(order -> order.getCustomerName() + "@" + order.getPlacedAt()).skip(2).limit(2).forEach(System.out::println);
```

**规则**：
- MUST 用 `sorted(comparing(Order::getField).reversed())` 表达按字段排序与倒序，MUST NOT 手写比较器反转逻辑。
- MUST 用 `skip(n).limit(m)` 实现分页（`skip` 跳过项、`limit` 限制总数），对应 MySQL 的 `limit`。
- MUST 用 `distinct()` 去重，MUST NOT 为去重额外引入中间 `Set`。
- SHOULD 在 `distinct` 前用 `map`/`flatMap` 先把元素投影成需要去重的字段。

**原文依据**：第 32 讲 `sorted`、`distinct`、`skip & limit` 三个小节，均类比 SQL 的 `order by`、`distinct`、`limit`。
**例外/边界**：原文未涉及。

### 2.5 `collect` 是终结操作，之后不能继续串联中间操作

**症状**：在 `collect(...)` 之后又接 `filter`/`map`，或在 `forEach` 之后继续链式调用，出现「流已被操作或关闭」的编译/运行错误。

**错误写法**：

```java
orders.stream().collect(toList()).filter(order -> order.getTotalPrice() > 40); // 流已终结，无法再串联中间操作
```

**正确写法**：

```java
// 先串联所有中间操作，最后一步做终结操作
orders.stream()
        .filter(order -> order.getTotalPrice() > 40)   // 中间操作
        .map(Order::getCustomerName)                   // 中间操作
        .collect(toList());                            // 终结操作
```

**规则**：
- MUST 记住中间操作只有 `filter`、`map`、`flatmap`、`sorted`、`distinct`、`limit`、`skip`，终结操作包括 `collect`、`forEach`、`toArray`、`min`、`max`、`count`、`anyMatch` 等。
- MUST 把终结操作放在链式调用的最后一步；导出数据后 MUST NOT 再串联中间操作。
- SHOULD 需要确认某个方法属于哪一类时，查阅 JDK 文档中 `terminal operation` 或 `intermediate operation` 的标注，或直接看源码方法定义与注释。

**原文依据**：第 32 讲 `collect` 小节开头对「终结」的定义，以及「查询 JDK 文档，搜索 terminal operation 或 intermediate operation」的建议。
**例外/边界**：原文未涉及 `peek` 的用法，也未涉及 Stream 的惰性求值机制与「流只能消费一次」的细节。

### 2.6 `Collectors.toMap` 的重复 Key 必须提供合并函数

**症状**：用 `toMap(Order::getCustomerName, Order::getPlacedAt)` 把「一个用户可能多次下单」的列表转成 Map，遇到重复 Key 直接失败；或为了绕开问题退回到 `for` 循环手工 `put`。

**错误写法**：

```java
// 一个用户名可能对应多个订单，Key 会重复
orders.stream().collect(toMap(Order::getCustomerName, Order::getPlacedAt));
```

**正确写法**：

```java
// Key 唯一时：订单 ID -> 下单用户名
orders.stream().collect(toMap(Order::getId, Order::getCustomerName)).entrySet().forEach(System.out::println);

// Key 可能重复时：必须给合并函数，只取最近一次下单时间
orders.stream()
        .collect(toMap(Order::getCustomerName, Order::getPlacedAt, (x, y) -> x.isAfter(y) ? x : y))
        .entrySet().forEach(System.out::println);
```

**规则**：
- MUST 在使用 `Collectors.toMap` 前确认 Key 是否唯一；只要 Key 可能重复，MUST 传入第三个参数作为合并函数，显式声明冲突时保留哪一个值。
- SHOULD 用 `Collectors.toMap` 直接完成「对象列表 → Map」的转换，而不是 `for` 循环 + `put`。
- SHOULD 用 `Collectors.toSet`/`Collectors.toCollection(LinkedList::new)` 指定收集结果类型，用 `Collectors.joining(",")`、`joining(",", "[", "]")` 做字符串拼接。

**原文依据**：第 32 讲 `collect` 小节的第四、第五个案例，原文对重复 Key 的说明是「一个用户可能多次下单，所以直接在这里进行了合并，只获取最近一次的下单时间」。
**例外/边界**：原文只给出了提供合并函数的写法，未说明不提供合并函数时具体抛出哪种异常。

### 2.7 `Collectors.groupingBy` 分组统计

**症状**：需要「按用户名统计下单数量/总金额」「按年月统计订单 ID 列表」时，手写 `Map<String, List<Order>>` 再遍历二次聚合。

**错误写法**：

```java
Map<String, List<Order>> map = new HashMap<>();
for (Order order : orders) {
    map.computeIfAbsent(order.getCustomerName(), k -> new ArrayList<>()).add(order);
}
// 再遍历 map 统计数量、排序……
```

**正确写法**：

```java
// 按用户名分组统计下单数量，按数量倒序
orders.stream().collect(groupingBy(Order::getCustomerName, counting()))
        .entrySet().stream().sorted(Map.Entry.<String, Long>comparingByValue().reversed()).collect(toList());

// 按用户名分组统计订单总金额
orders.stream().collect(groupingBy(Order::getCustomerName, summingDouble(Order::getTotalPrice)));

// 统计最受欢迎的商品：flatMap 展开后用 maxBy 直接取最大 Entry
orders.stream().flatMap(order -> order.getOrderItemList().stream())
        .collect(groupingBy(OrderItem::getProductName, summingInt(OrderItem::getProductQuantity)))
        .entrySet().stream()
        .collect(maxBy(Map.Entry.comparingByValue()))
        .map(Map.Entry::getKey).ifPresent(System.out::println);

// 按用户名分组，取该用户金额最大的订单（collectingAndThen 提取 Optional.get）
orders.stream().collect(groupingBy(Order::getCustomerName,
        collectingAndThen(maxBy(comparingDouble(Order::getTotalPrice)), Optional::get)))
        .forEach((k, v) -> System.out.println(k + "#" + v.getTotalPrice() + "@" + v.getPlacedAt()));

// 按下单年月分组统计订单 ID 列表；年月 + 用户名两次分组
orders.stream().collect(groupingBy(order -> order.getPlacedAt().format(DateTimeFormatter.ofPattern("yyyyMM")),
        mapping(order -> order.getId(), toList())));
orders.stream().collect(groupingBy(order -> order.getPlacedAt().format(DateTimeFormatter.ofPattern("yyyyMM")),
        groupingBy(order -> order.getCustomerName(), mapping(order -> order.getId(), toList()))));
```

**规则**：
- MUST 用 `groupingBy(分类函数, 下游收集器)` 完成分组统计，下游收集器按需选用 `counting`、`summingInt`、`summingDouble`、`maxBy`、`mapping`、`toList`、`collectingAndThen`。
- MUST 用 `Map.Entry.comparingByValue()`（必要时写成 `Map.Entry.<String, Long>comparingByValue()` 以显式指定泛型）对分组结果排序。
- MUST 用 `collectingAndThen(maxBy(...), Optional::get)` 把 `maxBy` 返回的 `Optional` 提取为实际值。
- MUST 用嵌套 `groupingBy`（外层年月、内层用户名）表达多级分组，而不是把两级 Key 手工拼成字符串。
- SHOULD 用 `flatMap` 先把订单展开为商品，再对商品名分组统计。

**原文依据**：第 32 讲 `groupBy` 小节的 8 个案例，覆盖 `counting`、`summingDouble`、两次 `summingInt`、`flatMap`+`summingInt` 排序取首、`maxBy`、`collectingAndThen`、`mapping`+`toList`、两次分组。
**例外/边界**：原文未涉及。

### 2.8 `partitioningBy` 分区

**症状**：需要按布尔条件把数据分成两组时，用 `groupingBy` 并手工返回 `true`/`false`，或分别写两遍过滤。

**错误写法**：

```java
Map<Boolean, List<Customer>> map = new HashMap<>();
map.put(true, new ArrayList<>());
map.put(false, new ArrayList<>());
for (Customer customer : Customer.getData()) {
    boolean ordered = orders.stream().mapToLong(Order::getCustomerId).anyMatch(id -> id == customer.getId());
    map.get(ordered).add(customer);
}
```

**正确写法**：

```java
// partitioningBy 配合 anyMatch，把用户分为下过订单和没下过订单两组
Customer.getData().stream().collect(
        partitioningBy(customer -> orders.stream().mapToLong(Order::getCustomerId)
                .anyMatch(id -> id == customer.getId())));
```

**规则**：
- MUST 用 `partitioningBy(Predicate)` 做布尔分区，其返回类型是 `Map<Boolean, List<T>>`，只有 `true` 和 `false` 两组。
- MUST 记住 `partitioningBy(predicate)` 等价于 `partitioningBy(predicate, toList())`，需要其他下游收集器时显式传第二个参数。

**原文依据**：第 32 讲 `partitionBy` 小节，给出 `partitioningBy` 方法签名与「是否下单」的测试代码。
**例外/边界**：原文未涉及。

### 2.9 基本类型流与装箱流的转换

**症状**：在 `IntStream`/`LongStream`/`DoubleStream` 与 `Stream<T>` 之间转换时类型对不上，或误以为 `IntStream.of(1, 2).boxed().toArray()` 得到的是 `int[]`。

**错误写法**：

```java
Stream.of(1, 2).toArray().getClass(); // Object[]，不是 int[]
```

**正确写法**：

```java
System.out.println(IntStream.of(1, 2).toArray().getClass());                            // class [I
System.out.println(Stream.of(1, 2).mapToInt(Integer::intValue).toArray().getClass());   // class [I
System.out.println(IntStream.of(1, 2).boxed().toArray().getClass());                    // class [Ljava.lang.Object;
System.out.println(IntStream.of(1, 2).asDoubleStream().toArray().getClass());           // class [D
System.out.println(IntStream.of(1, 2).asLongStream().toArray().getClass());             // class [J

Arrays.asList("a", "b", "c").stream()   // Stream<String>
        .mapToInt(String::length)       // IntStream
        .asLongStream()                 // LongStream
        .mapToDouble(x -> x / 10.0)     // DoubleStream
        .boxed()                        // Stream<Double>
        .mapToLong(x -> 1L)             // LongStream
        .mapToObj(x -> "")              // Stream<String>
        .collect(Collectors.toList());
```

**规则**：
- MUST 用 `mapToInt`/`mapToLong`/`mapToDouble` 从对象流转为基本类型流，用 `mapToObj`/`boxed` 从基本类型流转回对象流。
- MUST 用 `asDoubleStream`/`asLongStream` 在基本类型流之间转换，并注意 `boxed()` 后 `toArray()` 得到的是包装类型数组而非基本类型数组。

**原文依据**：第 32 讲「创建流」中 `primitive()` 测试方法，逐行注释了每种转换的数组类型。
**例外/边界**：原文未涉及。

### 2.10 本册未覆盖、但容易与上述内容混淆的点

**规则**：
- MUST NOT 把下列原文未涉及的内容当成第 31–33 讲的结论来引用：`peek` 的用法与误用、Stream 的惰性求值机制、`forEach` 对外部变量（effectively final）的限制、「流只能消费一次」、`parallelStream` 搭配非线程安全集合、`BiFunction`、`Optional.flatMap` 与 `orElseGet`、`Duration`。
- MUST 注意 `LocalDate`/`LocalDateTime` 等新日期时间类型：原文明确说明「后面有单独一节课去讲 Java 8 的日期时间类型，所以这里就不赘述了」；本册只在示例中出现 `LocalDateTime.now().minusMonths(6)`、`isAfter`、`format(DateTimeFormatter.ofPattern("yyyyMM"))` 等用法，`Duration` 原文未涉及。

**原文依据**：第 31 讲开头对日期时间类型「单独一节课」的说明；其余条目为原文未涉及项，按本册要求显式标注。
**例外/边界**：原文未涉及。

## 三、问题定位与排错套路

### 3.1 先明确「在哪个环境排错」，再决定手段

**症状**：把生产环境当开发环境用，试图远程附加调试工具单步调试；或反过来，在测试环境还在靠肉眼读代码猜问题，不利用造数据、造压力的能力。

**规则**：
- MUST 在开发环境排错时充分利用单步调试，必要时把程序调试到 JDK 或三方类库内部进行分析。
- MUST 在测试环境使用 JDK 自带的 `jvisualvm` 或阿里的 `Arthas` 附加到远程 JVM 进程排查；并 MUST 利用测试环境可以造数据、造压力的条件，对偶发问题主动构造场景让问题更容易出现。
- MUST 认识到生产环境排错的两大限制：权限管控严格，一般不允许调试工具从远程附加进程；且要求以恢复为先，难以留出充足时间慢慢排查。
- MUST 承认生产环境是「流量真实、访问量大、网络权限管控严格、环境复杂」因而最容易出问题、出问题也最多的环境，生产问题的排查主要依赖监控。

**原文依据**：第 33 讲「在不同环境排查问题，有不同的方式」。
**例外/边界**：原文未涉及二分定位、最小化复现这类通用定位手段。

### 3.2 三大依据：日志、监控、快照

**症状**：出问题时手上只有一句「用户说很慢」，没有错误日志、没有分层监控曲线、没有堆快照，只能靠猜。

**规则**：
- MUST 确保错误、异常信息可以被完整地记录到文件日志中，并确保生产上程序的日志级别是 INFO 以上。
- MUST 使用合理的日志优先级：DEBUG 用于开发调试、INFO 用于重要流程信息、WARN 用于需要关注的问题、ERROR 用于阻断流程的错误。
- MUST 建立多层次监控：主机层（CPU、内存、磁盘、网络；部署在虚拟机或 Kubernetes 集群时，物理机之外还要对虚拟机或 Pod 做同样监控，有一层 OS 就要做一层监控）、网络层（专线带宽、交换机基本情况、网络延迟）、中间件与存储（除进程的 CPU/内存/磁盘 IO/网络基本指标外，更要监控组件内部重要指标，如用 Prometheus 的 exporter 对接各类中间件与存储）、应用层（JVM 进程的类加载、内存、GC、线程等，如用 Micrometer，并确保能收集保存应用日志与 GC 日志）。
- MUST 为生产 Java 应用设置 `-XX:+HeapDumpOnOutOfMemoryError` 与 `-XX:HeapDumpPath=…` 两个 JVM 参数，在出现 OOM 时保留堆快照。
- SHOULD 用 MAT 分析堆快照。

**原文依据**：第 33 讲「生产问题的排查很大程度依赖监控」，原文把日志、监控、快照称为还原现场的关键信息。
**例外/边界**：原文未涉及。

### 3.3 先把问题分类，再逐层缩小范围

**症状**：拿到问题就直接钻进代码；或把外部因素（主机、中间件、数据库）当成应用 Bug 反复改代码。

**规则**：
- MUST 先定位问题出在哪个层次：是 Java 应用程序自身的问题，还是外部因素导致的问题。先查程序是否有异常（异常信息一般比较具体，可以马上定位大概方向）；对于资源消耗型问题往往没有异常，必须靠指标监控配合显性问题点定位。
- MUST 按三类问题分别处置：一是发布后的 Bug，回滚后可以立即解决，回滚后再慢慢分析版本差异；二是外部因素，按主机层面问题与组件（中间件、存储）问题分别排查；三是系统资源不够造成的系统假死，先通过重启和扩容解决，之后再分析，但最好留一个节点作为现场。
- MUST 在排查主机层面问题时按资源类型选工具：CPU 用 `top`、`vmstat`、`pidstat`、`ps`；内存用 `free`、`top`、`ps`、`vmstat`、`cachestat`、`sar`；IO 用 `lsof`、`iostat`、`pidstat`、`sar`、`iotop`、`df`、`du`；网络用 `ifconfig`、`ip`、`nslookup`、`dig`、`ping`、`tcpdump`、`iptables`。
- MUST 排查组件问题时按四步走：排查组件所在主机是否有问题；排查组件进程基本情况、观察各种监控指标；查看组件日志输出特别是错误日志；进入组件控制台用命令查看运作情况。

**原文依据**：第 33 讲「分析定位问题的套路」。
**例外/边界**：原文未涉及。

### 3.4 CPU 高与内存问题的标准流程

**症状**：线上 CPU 打满或 OOM，却只在应用日志里翻找，不知道 `top -Hp`、`jstack`、堆转储、MAT 这条链路。

**规则**：
- MUST 在 CPU 高且现场还在时按序定位：`top -Hp pid` 找高 CPU 线程 → 输入大写 `P` 按 CPU 排序 → 把线程 ID 转为 16 进制 → 在 `jstack` 输出的线程栈中搜索该 ID，得到当时的调用栈。
- MUST 无法直接运行 `top` 时改用采样法：每隔固定秒数（如 10 秒）运行一次 `jstack`，采样几次后对比出始终处于运行状态的线程。
- MUST 现场消失后用排除法看 CPU 高三类成因：突发压力（用反向代理如 Nginx 的 URL/Access Log 与日志量确认，看监控的 JVM 线程数；资源无明显异常时用压测 + Profiler（`jvisualvm` 具备）定位热点方法，线程数异常膨胀则需调参）、GC（看 GC 指标与 GC Log，确认后内存使用很可能也不正常，按内存流程继续分析）、死循环或不正常处理流程（结合应用日志，重点看日志量异常部分）。
- MUST 对内存泄漏或 OOM 先堆转储再用 MAT 分析：堆转储含堆现场全貌与线程栈，一般看支配树图、直方图即可发现占用大量内存的对象。
- MUST 记住 Java 进程内存不止堆区，还包括线程使用的内存（线程个数 × 每个线程的线程栈）和元数据区，每个内存区都可能 OOM；结合监控看线程数、已加载类数量，并检查 JVM 参数是否不合理地限制了资源。
- MUST 记住 IO 问题除非是代码引起资源不释放，否则通常不是 Java 进程内部因素；网络问题一般也由外部因素引起，连通性问题结合异常信息通常易定位，性能或瞬断问题先用 `ping` 简单判断，不行再用 `tcpdump` 或 Wireshark。

**原文依据**：第 33 讲关于 CPU 使用高、内存泄露或 OOM、IO、网络四类问题的分析流程。
**例外/边界**：原文指出堆转储后使用 MAT 的详细分析方式会在第 5 篇加餐中展开。

### 3.5 定位问题时必须避开的九个误区

**规则**：
- MUST 区分「鸡」与「蛋」：慢且线程数增多时，既可能是逻辑问题或外部依赖慢（原 10TPS 下 1 秒完成只需 10 个线程，变成 10 秒完成就需 100 个线程），也可能是请求量增大导致线程增多、CPU 不足加上下文切换使处理变慢；必须结合内部表现与入口流量判断「慢」是根因还是结果。
- MUST 用分类寻找规律：看问题在 10 台负载均衡服务器上是否均匀分布、是否集中在某一类线程（日志一般记录线程名）、大量 TCP 连接主要连向哪个服务（用 `netstat`）。
- MUST 按调用拓扑分析，不能想当然：Nginx 返回 502 时下游不一定是 Java 程序（拓扑可能是 Nginx → Traefik Ingress → 应用）；用 Spring Cloud Feign 出现连接超时也不一定是服务端问题，可能是客户端通过 URL 直连而非经 Eureka 服务发现，实际连的是已宕机的 Nginx 代理。
- MUST 关注资源限制类问题：曲线上升后稳定在一条水平线上一般就是达到了瓶颈（带宽升到 120MB 左右不动，很可能是打满 1GB 网卡或传输带宽；数据库活跃连接数升到 10 个不动，很可能是连接池打满）。
- MUST 考虑资源相互影响：内存泄露导致大量 Full GC 会把 CPU 消耗在 GC 上；把数据缓存在内存队列做异步 IO 时，网络或磁盘问题会引起内存暴涨。
- MUST 排查网络问题时区分客户端、传输、服务端三方面：数据库访问慢可能是客户端（连接池不够、GC 停顿、CPU 占满）、传输环节（光纤、防火墙、路由表）或服务端（MySQL 慢日志）；服务端慢一般能看到慢日志，传输慢可用 `ping` 定位，排除两者且仅部分客户端访问慢时需怀疑客户端本身。
- MUST 结合趋势类工具与快照类工具：`jstat`、`top`、监控曲线属趋势类，用于观察变化、定位大概问题点；`jstack` 与 MAT 属快照类，用于分析某一时刻的细节；先趋势后快照，反过来容易误判，缺少趋势工具时至少提取多个快照对比。
- MUST NOT 轻易怀疑监控：先看该监控对不出问题的应用是否显示正常，正常就应相信监控而不是自己的经验。
- MUST 在因监控缺失等原因无法定位根因时做三件事：补齐日志、监控、快照；针对问题症状做好实时报警；考虑热备方案，以便第一时间切换并保留老系统现场。

**原文依据**：第 33 讲「分析和定位问题需要注意的九个点」。
**例外/边界**：原文说明分析问题很多时候靠经验，很难找到完整的方法论。

### 3.6 复盘：把故障变成资产

**规则**：
- MUST 在定位到问题原因后做好记录和复盘，复盘要做到四点：记录完整的时间线、处理措施、上报流程等信息；分析问题的根本原因；给出短、中、长期改进方案（包括但不限于代码改动、SOP、流程），并记录跟踪每一个方案直到闭环；定期组织团队回顾过去的故障。

**原文依据**：第 33 讲「重点回顾」末尾对复盘的要求。
**例外/边界**：原文未涉及。

## 自查清单

- [ ] 代码中没有「只有一个抽象方法」的匿名类未被替换为 Lambda 或方法引用。
- [ ] 没有把 Lambda 表达式当成匿名类的语法糖来理解或解释。
- [ ] 自定义函数式接口前已确认 `java.util.function` 的 43 个标准接口无法满足需求，且接口用 `@FunctionalInterface` 标注、只有单一抽象方法。
- [ ] `Supplier.get`、`Predicate.test/and`、`Consumer.accept/andThen`、`Function.apply/andThen/compose`、`BinaryOperator` 的用法与签名匹配。
- [ ] 方法引用（`String::new`、`Integer::sum`、`String::toUpperCase`、`System.out::println`）已替代仅做转发的 Lambda。
- [ ] 明确 `default` 方法不影响函数式接口「只有一个抽象方法」的判定。
- [ ] 集合的转换、过滤、聚合已用 `map`/`filter`/`mapToDouble`/`average` 改写，且保留了对空结果的处理（如 `orElse(0)`）。
- [ ] 判空逻辑使用 `Optional.ofNullable(...).orElse/orElseThrow`、`map`、`filter`，没有在无兜底分支时直接 `get()`。
- [ ] 缓存写入使用 `ConcurrentHashMap.computeIfAbsent`，没有 `containsKey` + `get` + `put` 的手写三段式。
- [ ] 递归搜索使用 `Files.walk` 并放在 try-with-resources 中，受检异常通过 `ThrowingFunction.unchecked` 包装。
- [ ] 并行流没有依赖执行顺序；设置 `java.util.concurrent.ForkJoinPool.common.parallelism` 的代码位于应用启动阶段。
- [ ] 知晓 `parallel()`/`parallelStream()` 使用公共 `ForkJoinPool.commonPool()`（默认并行度为 CPU 核心数 -1），业务代码中线程池被重用而非随用随建。
- [ ] 创建流时用了正确的五种方式之一，`Stream.iterate`/`Stream.generate` 都带 `limit`。
- [ ] 嵌套集合的展开使用 `flatMap`/`flatMapToDouble`，没有出现 `Stream<List<T>>` 直接做下游操作。
- [ ] 排序用 `sorted(comparing(...).reversed())`，分页用 `skip`/`limit`，去重用 `distinct`。
- [ ] `collect` 等终结操作位于链式调用末尾，之后没有再串联 `filter`/`map`/`sorted` 等中间操作。
- [ ] 所有 `Collectors.toMap` 都确认过 Key 唯一性，可能重复时已传入合并函数。
- [ ] 分组统计用 `groupingBy` + 下游收集器（`counting`/`summingInt`/`summingDouble`/`maxBy`/`mapping`/`collectingAndThen`），多级分组用嵌套 `groupingBy`。
- [ ] 布尔分区用 `partitioningBy`，并知晓其返回 `Map<Boolean, List<T>>`。
- [ ] 基本类型流与对象流之间用 `mapToInt`/`mapToLong`/`mapToDouble`/`boxed`/`mapToObj` 正确转换。
- [ ] 排错前先确认环境（开发/测试/生产），生产环境不假设可以远程附加调试工具。
- [ ] 生产日志级别为 INFO 以上，错误与异常完整落盘，日志优先级使用正确。
- [ ] 主机、网络、中间件与存储、应用四层监控齐备，OOM 参数 `-XX:+HeapDumpOnOutOfMemoryError` 与 `-XX:HeapDumpPath` 已配置。
- [ ] CPU 高问题按 `top -Hp` → `P` 排序 → 线程 ID 转 16 进制 → `jstack` 搜索的流程排查；内存问题先堆转储再用 MAT 看支配树图/直方图。
- [ ] 排错时区分客户端、传输、服务端三方面，并先看趋势类工具再看快照类工具。
- [ ] 无法定位根因时已补齐日志/监控/快照、设置实时报警并评估热备方案。
- [ ] 故障复盘覆盖时间线与处理措施、根本原因、短中长期改进方案闭环、定期团队回顾四项。
